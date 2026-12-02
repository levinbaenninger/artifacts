# Backend stack research: Effect 4.2 + D1 + Drizzle + Better Auth on Workers

Date 2026-12-02. Packages were unpacked into fresh dirs under `/tmp/rsch-eff/`. The snippets below form
one project (`/tmp/rsch-proj`) that passes `effect-tsgo tsc -p tsconfig.json` (exit 0, two suggestions);
not run in workerd. Labels: **[V-src]** package source/`.d.ts` · **[V-tc]** typechecked · **[V-run]** CLI
run · **[docs]** shipped JSDoc/README · **[inferred]** unchecked judgment.

## Pinned versions (npm dist-tags, today)

| package | version | note |
|---|---|---|
| `effect` | 4.2.0 (`latest`) | v3 is now on the `prev` tag (3.22.6) |
| `@effect/platform-cloudflare` | 4.2.0 | Cluster on DOs; optional peer `@alchemy.run/cloudflare` v2 beta |
| `@effect/sql-d1` | 4.2.0 | peer `effect ^4.2.0` |
| `drizzle-orm` / `drizzle-kit` | 1.0.0-rc.6 (`rc`) | `latest` is still 0.45.4 / 0.31.11 |
| `better-auth` | 1.7.29 | peer `drizzle-orm ^0.45.2 \|\| >=1.0.0-rc.1 <2` |
| `@better-auth/api-key`, `@better-auth/drizzle-adapter`, `auth` (CLI) | 1.7.29 | |
| `typescript` / `@effect/tsgo` | 7.0.2 (native) / 0.74.1 | `@effect/language-service` 0.87.5 is the TS<7 plugin |

Repo: both `effect` and `@effect/platform-cloudflare` point at `github.com/Effect-TS/effect` (v4 now
publishes from the main repo) **[V-src]**.

---

## 1. Effect 4 module layout and a Worker HttpApi

**Correction to the brief:** in 4.2.0 these modules are not under `effect/unstable/*`. The `exports`
of `effect/package.json` are top-level subpaths **[V-src]**:

| import | modules |
|---|---|
| `effect` | `Effect, Layer, Context, Schema, Redacted, Scheduler, Config, …` (Schema lives in core) |
| `effect/http-api` | `HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSecurity, HttpApiClient, HttpApiError, HttpApiSchema, HttpApiScalar, HttpApiSwagger, HttpApiTest, OpenApi` |
| `effect/http` | `HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse, HttpMiddleware, FetchHttpClient, HttpClient, …` |
| `effect/sql` | `SqlClient, SqlError, Migrator, SqlModel, SqlSchema, SqlResolver, Statement` |
| `effect/ai` | `McpServer, McpProtocol, McpSchema, Tool, Toolkit, LanguageModel, …` |
| `effect/cluster`, `effect/rpc`, `effect/workflow`, `effect/persistence` | Cluster / RPC / Workflow |

Most are `@stability unstable` (tsgo's `unstableApiUsage`; turned off in §4). The package ships
`AGENTS.md` and `ai-docs/src/**` examples (HttpApi: `ai-docs/src/51_http-server/`), the best reference
**[V-src]**. `@effect/platform-cloudflare@4.2.0` covers only Cluster/Durable Objects/Workflows
(`CloudflareCluster, CloudflareDurableObjects, CloudflareWorkflowEngine, CloudflarePersistedQueue,
CloudflareTracer, AlchemyCloudflareCluster`); a plain Worker `fetch` uses `HttpRouter.toWebHandler` from
`effect/http` **[V-src]**.

### Facts from source that shape the Worker entry

- `HttpRouter.toWebHandler(layer)` returns `{ handler(request, context?), dispose, ready }`. The layer
  build starts immediately, and requests wait for it **[V-src]**.
- Its JSDoc Workers "Gotchas" **[docs]**: build the handler at module scope (fibers started inside
  `fetch` capture that request's async context); no request-time I/O during layer build; read bindings
  from `import { env } from "cloudflare:workers"`; provide `new Scheduler.MixedScheduler("sync")`.
- `handler(request, context)` takes a per-request `Context` (required if the layer leaves request-level
  requirements; also how to inject `ExecutionContext`) **[V-src]**.
- Multi-scheme security is **any-of**: schemes tried in key order, first success wins; a scheme failure
  falls through, only an endpoint-handler error stops it. A missing `Authorization` header decodes to
  `Redacted("")`, so check for empty **[V-src]**.
- Bridge Better Auth with `HttpServerRequest.toWeb(req)` and `HttpServerResponse.fromWeb(res)` **[V-src]**.

### Code (all [V-tc])

`src/env.d.ts`: `declare namespace Cloudflare { interface Env { DB: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string; GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string } }`

`src/api.ts` defines the API and an auth middleware that accepts either a Bearer token (an API key or a
session token) or the Better Auth session cookie:
```ts
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSecurity } from "effect/http-api"
import { getAuth } from "./auth.ts"
import { Db } from "./db.ts"
import { artifact } from "./schema.ts"

export class CurrentUser extends Context.Service<CurrentUser, { readonly id: string; readonly via: "session" | "apiKey" }>()("app/CurrentUser") {}
export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", { message: Schema.String }, { httpApiStatus: 401 }) {}

export class Authentication extends HttpApiMiddleware.Service<Authentication, { provides: CurrentUser; requires: never }>()(
  "app/Authentication",
  {
    security: {
      bearer: HttpApiSecurity.bearer,
      // Better Auth's cookie name is "__Secure-" prefixed on https; use "better-auth.session_token" on http dev.
      cookie: HttpApiSecurity.apiKey({ in: "cookie", key: "__Secure-better-auth.session_token" })
    },
    error: Unauthorized
  }
) {}

const ArtifactJson = Schema.Struct({ id: Schema.String, title: Schema.String, kind: Schema.Literals(["html", "markdown"]) })

export class ArtifactsGroup extends HttpApiGroup.make("artifacts")
  .add(
    HttpApiEndpoint.get("list", "/", { success: Schema.Array(ArtifactJson) }),
    HttpApiEndpoint.post("create", "/", {
      payload: Schema.Struct({ title: Schema.String, kind: Schema.Literals(["html", "markdown"]), body: Schema.String }),
      success: ArtifactJson
    })
  )
  .middleware(Authentication)
  .prefix("/api/artifacts") {}

export class Api extends HttpApi.make("artifacts-api").add(ArtifactsGroup) {}

const webHeaders = Effect.map(HttpServerRequest.HttpServerRequest, (req) => new Headers(Object.entries(req.headers)))

const fromSession = Effect.fn("Authentication.fromSession")(function*() {
  const headers = yield* webHeaders
  const session = yield* Effect.tryPromise({
    try: () => getAuth().api.getSession({ headers }),
    catch: () => new Unauthorized({ message: "session lookup failed" })
  })
  if (!session) return yield* new Unauthorized({ message: "no session" })
  return CurrentUser.of({ id: session.user.id, via: "session" })
})

const fromApiKey = Effect.fn("Authentication.fromApiKey")(function*(key: string) {
  const res = yield* Effect.tryPromise({
    try: () => getAuth().api.verifyApiKey({ body: { key } }),
    catch: () => new Unauthorized({ message: "api key lookup failed" })
  })
  if (!res.valid || !res.key) return yield* new Unauthorized({ message: "invalid api key" })
  return CurrentUser.of({ id: res.key.referenceId, via: "apiKey" }) // referenceId = userId by default
})

export const AuthenticationLive = Layer.succeed(Authentication, Authentication.of({
  bearer: Effect.fn(function*(httpEffect, { credential }) {
    const token = Redacted.value(credential)
    if (token === "") return yield* new Unauthorized({ message: "missing bearer token" })
    const user = token.startsWith("art_") ? yield* fromApiKey(token) : yield* fromSession() // bearer() plugin handles session tokens
    return yield* Effect.provideService(httpEffect, CurrentUser, user)
  }),
  cookie: Effect.fn(function*(httpEffect) {
    return yield* Effect.provideService(httpEffect, CurrentUser, yield* fromSession())
  })
}))

export const ArtifactsLive = HttpApiBuilder.group(Api, "artifacts", Effect.fn(function*(handlers) {
  const db = yield* Db
  return handlers.handleAll({
    list: () => Effect.flatMap(CurrentUser, (u) => db.query.artifact.findMany({ where: { ownerId: u.id } })).pipe(Effect.orDie),
    create: ({ payload }) => Effect.gen(function*() {
      const user = yield* CurrentUser
      const row = { id: crypto.randomUUID(), ownerId: user.id, title: payload.title, kind: payload.kind, createdAt: new Date() }
      yield* db.insert(artifact).values(row)
      return row
    }).pipe(Effect.orDie)
  })
}))
```
Middleware handlers can `yield* HttpServerRequest` **[V-tc]**. Expect a `leakingRequirements` suggestion
on `Authentication`; ignore or add `/** @effect-expect-leaking HttpServerRequest | ParsedSearchParams | RouteContext */`.

`src/worker.ts` is the Worker entry. It serves the HttpApi, Better Auth's routes and MCP from one module-scope handler:
```ts
import { Effect, Layer, Scheduler } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api, ArtifactsLive, AuthenticationLive } from "./api.ts"
import { getAuth } from "./auth.ts"
import { Db } from "./db.ts"
import { McpLive } from "./mcp.ts"

const AuthRoutes = HttpRouter.add("*", "/api/auth/*", Effect.gen(function*() {
  const req = yield* HttpServerRequest.HttpServerRequest
  const webReq = yield* HttpServerRequest.toWeb(req)
  return HttpServerResponse.fromWeb(yield* Effect.promise(() => getAuth().handler(webReq)))
}))

const ApiRoutes = HttpApiBuilder.layer(Api, { openapiPath: "/api/openapi.json" }).pipe(
  Layer.provide(ArtifactsLive),
  Layer.provide(AuthenticationLive)
)

const SyncScheduler = Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))

const App = Layer.mergeAll(ApiRoutes, AuthRoutes, McpLive).pipe(
  Layer.provide(Db.layer),
  Layer.provide(HttpServer.layerServices),
  Layer.provideMerge(SyncScheduler)
)

const { handler } = HttpRouter.toWebHandler(App) // module scope, per the Workers gotcha

export default { fetch: (request: Request) => handler(request) } satisfies ExportedHandler<Cloudflare.Env>
```
**[inferred]** Alchemy v2 also allows `Cloudflare.Worker(..., Effect.gen(...))` returning `{ fetch }` (shape
shown in the platform-cloudflare README); the Alchemy research should confirm how `DB` binds to this entry.

---

## 2. D1 + Drizzle + Effect 4

| option | status |
|---|---|
| `@effect/sql-d1@4.2.0` | **Exists for v4** **[V-src]**. `D1Client.layer({ db })` provides both `D1Client` and `SqlClient`. It has prepared-statement caching and `client.batch([...stmts])`. `withTransaction` **dies** ("transactions are not supported in D1"), and streaming is not implemented. |
| `@effect/sql-drizzle@0.51` | **Dead end.** Its peers are `effect ^3.22`, `@effect/sql ^0.52` and `drizzle-orm <0.50` **[V-src]**. |
| `drizzle-orm@1.0.0-beta.1-cdf226f` (`effect` tag) | **Dead end.** Its peers are `effect >=3.17`, `@effect/sql-sqlite-node` (Effect 3) **[V-src]**. |
| **`drizzle-orm@1.0.0-rc.6` → `drizzle-orm/effect-d1`** | **Pick this.** Its peers are `effect >=4.0.0` and `@effect/sql-d1 >=4.0.0` **[V-src]**. `make({ relations })` → `Effect<EffectSQLiteD1Database, never, D1Client \| EffectLogger>`. `makeWithDefaults` supplies a no-op logger. Queries are yieldable Effects that fail with `EffectDrizzleQueryError`. RQB v2 (`db.query.x.findMany({ where: {...} })`) works **[V-tc]**. |

Gotchas with the pick:
- `db.transaction(...)` on `effect-d1` calls `client.withTransaction`, which **dies** on D1, and the
  Effect DB has **no `batch`** **[V-src]**. For atomic multi-statement writes use `D1Client.batch([...])`
  with `sql` statements **[V-src]**, or Promise drizzle's `db.batch([...])` in `Effect.tryPromise`
  **[inferred]**. Promise drizzle's `db.transaction` sends `begin`/`commit`, which D1 rejects **[V-src SQL; rejection from docs]**.
- Drizzle 1.0 is `rc` and every `D1Client` API is `@stability unstable`.
- `D1Client.make` does no I/O at build (no probe query), so building it at module scope from
  `cloudflare:workers` `env` is safe **[V-src]**.

`src/schema.ts` (drizzle 1.0 relations API):
```ts
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { defineRelations } from "drizzle-orm"
import * as authSchema from "./auth-schema.ts" // generated by the Better Auth CLI (below)
export const artifact = sqliteTable("artifact", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["html", "markdown"] }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull()
})
export const { authRelations, ...authTables } = authSchema
export const relations = { ...defineRelations({ artifact, ...authTables }), ...authRelations }
```

`src/db.ts` **[V-tc]**:
```ts
import { Context, Effect, Layer } from "effect"
import * as D1Drizzle from "drizzle-orm/effect-d1"
import { D1Client } from "@effect/sql-d1"
import { env } from "cloudflare:workers"
import { relations } from "./schema.ts"

const makeDb = D1Drizzle.makeWithDefaults({ relations })
export class Db extends Context.Service<Db, Effect.Success<typeof makeDb>>()("app/Db") {
  static readonly layer = Layer.effect(Db, makeDb).pipe(Layer.provide(D1Client.layer({ db: env.DB })))
}
```

### drizzle-kit 1.0 migrations for D1 [V-run]

```ts
// drizzle.config.ts
import { defineConfig } from "drizzle-kit"
export default defineConfig({ dialect: "sqlite", schema: "./src/schema.ts", out: "./migrations" })
// For push/studio against remote D1, add: driver: "d1-http", dbCredentials: { accountId, databaseId, token }  [V-src types]
```
- `drizzle-kit generate --name init` writes **`migrations/20261202160154_init/migration.sql` +
  `snapshot.json`** (folder per migration, not flat `0000_x.sql`) **[V-run]**. `wrangler d1 migrations
  apply` expects flat files **[inferred, not re-checked]**.
- **Alchemy reads that layout natively**: `@alchemy.run/sql@2.0.0-beta.87` `Migrations/Detect.ts` handles
  "drizzle-kit v1 … `<ts>_<name>/migration.sql`" **[V-src]**. Use `Cloudflare.D1.Database("db", {
  migrations: "./migrations" })` or `migrations: yield* Drizzle.Schema(...)`; Alchemy tracks state in
  `__alchemy_migrations` and adopts drizzle/wrangler history one-way **[docs]**. Recommendation: generate
  with drizzle-kit, let Alchemy apply on deploy.

---

## 3. Better Auth 1.7.29 on Workers (drizzle/D1, GitHub, agent tokens)

Facts from source:
- **Adapter:** with drizzle 1.0 import **`@better-auth/drizzle-adapter/relations-v2`** (builds RQB-v2
  object `where` via `convertNewWhereClause`) **[V-src]**. The default `better-auth/adapters/drizzle`
  passes v1-style SQL `where` to `db.query` **[V-src]**, which likely breaks joins/`findFirst` on drizzle
  1.0 **[inferred]**. Add `@better-auth/drizzle-adapter` as a direct dependency.
- **Pass the auth tables.** The adapter resolves tables via `config.schema ?? db._.relations[m].table ??
  db._.fullSchema` and throws "model … not found" otherwise **[V-src]**. Pass `schema: authTables` *and*
  include them in drizzle `relations` (code below) **[V-tc]**.
- **Transactions:** adapter `transaction` defaults to `false` (sequential); its other `db.transaction`
  calls are MySQL-only branches **[V-src]**. Safe on D1 if you leave it `false`.
- **Two drizzle instances, one binding:** Better Auth needs Promise `drizzle-orm/d1`; app code uses
  `drizzle-orm/effect-d1`. Both wrap `env.DB`; fine.
- **API keys left core:** in 1.7 `apiKey` is the separate **`@better-auth/api-key`** package **[V-src]**.
  Keys are hashed by default; `defaultPrefix`, permissions, rate limits, expiry. `references` defaults
  to `"user"`, so `key.referenceId` is the userId. Verify with `auth.api.verifyApiKey({ body: { key,
  permissions? } })` → `{ valid, error, key }`. Default header `x-api-key` (`apiKeyHeaders`).
  `enableSessionForAPIKeys` is documented "not recommended for production" **[V-src/docs]**.
- **`bearer()`** only turns `Authorization: Bearer <session token>` into the session cookie (one option,
  `requireSignature`) **[V-src]**; the token dies with the session.
- **Related plugins (exist, [V-src]):** `better-auth/plugins/device-authorization` (OAuth device flow,
  for CLI login); `@better-auth/oauth-provider` (app as OAuth AS, the path to spec MCP OAuth);
  `@better-auth/agent-auth@0.6.2` (pre-1.0, skip).

**Agent tokens: use `apiKey`** (long-lived, hashed, revocable, scoped, prefixed so middleware routes on
`art_`). Keep `bearer()` only for session tokens from SPA/CLI. CLI flow: device-authorization login →
session → mint a named API key **[inferred]**.

**Per-request instantiation is unnecessary:** `cloudflare:workers` exports `env` at module scope
**[V-src]**. Use a lazily memoized instance per isolate, built on first use in a request **[V-tc]**;
top-level construction is unverified against workerd's global-scope rules **[inferred-risky]**.

`src/auth.ts` **[V-tc]**:
```ts
import { betterAuth } from "better-auth"
import { bearer } from "better-auth/plugins/bearer"
import { apiKey } from "@better-auth/api-key"
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2"
import { drizzle } from "drizzle-orm/d1"
import { env } from "cloudflare:workers"
import { authTables, relations } from "./schema.ts"

const make = (e: Cloudflare.Env) =>
  betterAuth({
    secret: e.BETTER_AUTH_SECRET,
    baseURL: e.BETTER_AUTH_URL,
    database: drizzleAdapter(drizzle(e.DB, { relations }), { provider: "sqlite", schema: authTables }), // transaction: false (default)
    socialProviders: { github: { clientId: e.GITHUB_CLIENT_ID, clientSecret: e.GITHUB_CLIENT_SECRET } },
    plugins: [bearer(), apiKey({ defaultPrefix: "art_" })]
  })

export type Auth = ReturnType<typeof make>
let cached: Auth | undefined
export const getAuth = (): Auth => (cached ??= make(env))
```
- The GitHub OAuth callback URL is `${BETTER_AUTH_URL}/api/auth/callback/github` **[docs/inferred,
  standard Better Auth path]**.
- Mount it with the `AuthRoutes` route in §1.
- `getSession` is called from the HttpApi security middleware via `Effect.tryPromise` in §1 **[V-tc]**.

### Schema generation [V-run]
The CLI is now the **`auth`** package (`@better-auth/cli` is stuck at 1.4.21). It stubs
`cloudflare:workers`, so a config importing `env` loads **[V-src]**. It needs a module exporting `auth`:
keep `src/auth.cli.ts` = the same `betterAuth({...})` as above but `export const auth = …`, with dummy
GitHub creds and no `schema`/`relations` (they don't exist yet on first run) **[V-run]**.
```sh
npx auth@1.7.29 generate --config src/auth.cli.ts --output src/auth-schema.ts -y
npx drizzle-kit generate --name auth   # then deploy (Alchemy applies)
```
The run produced `user`, `session`, `account`, `verification` and `apikey` tables (snake_case columns,
`apikey.reference_id`), plus `export const authRelations = defineRelationsPart(...)`. That is drizzle
1.0 syntax, so merge it into your `defineRelations` **[V-run]**.

---

## 4. @effect/tsgo 0.74.1 and @effect/language-service

- **`@effect/tsgo`**: the Effect Language Service built into TypeScript-Go (TS 7 native), tsrs and
  Oxlint, shipped as patched native binaries (bin `effect-tsgo`) **[V-src]**. Supports TS `7.0.2`,
  `7.1.0-beta`, `7.1.0-dev.20261126.1`; Oxlint 1.93–1.95 **[docs]**.
- **`@effect/language-service`**: legacy TS-server plugin; README: "If you are using TypeScript 7.0 or
  newer, use `@effect/tsgo` instead". Both read the same plugin entry `"name": "@effect/language-service"` **[docs]**.

Install and run:
```sh
npm i -D typescript@7.0.2 @effect/tsgo@0.74.1
npx effect-tsgo tsc -p tsconfig.json   # typecheck + Effect diagnostics, no node_modules patching [V-run]
```
Alternatives **[docs/`--help`]**: `npx @effect/tsgo setup --help` (non-interactive setup), `effect-tsgo
patch` (so plain `tsc`/editors load it), `effect-tsgo vp check` (Vite+ lint with Effect rules),
`effect-tsgo diagnostics --project tsconfig.json` (structured output).

tsconfig used for the verification run **[V-run]**:
```jsonc
{ "compilerOptions": {
    "target": "es2022", "module": "esnext", "moduleResolution": "bundler", "lib": ["es2023"],
    "types": ["@cloudflare/workers-types"], "strict": true, "exactOptionalPropertyTypes": true,
    "noEmit": true, "skipLibCheck": true, "allowImportingTsExtensions": true,
    "plugins": [{ "name": "@effect/language-service", "diagnosticSeverity": { "unstableApiUsage": "off" } }] } }
```
Rules that caught real mistakes during the run: `missingEffectContext` (tool handler required
`CurrentUser` undeclared), `effectFnImplicitAny`, `missingLayerContext`. Also useful: `floatingEffect`,
`outdatedApi` (v3→v4 renames), `leakingRequirements`, `schemaClassMissingBrand` **[V-run]**.
Exit-code knobs: `ignoreEffectSuggestionsInTscExitCode`, `ignoreEffectWarningsInTscExitCode` and
`ignoreEffectErrorsInTscExitCode` **[docs]**.

---

## 5. Effect Cluster on Cloudflare: verdict "not for this app (yet)"

- `effect/cluster` (Entity, Singleton, ClusterCron, Sharding, SqlMessageStorage, …) is in core
  **[V-src]**.
- `@effect/platform-cloudflare@4.2.0` runs Cluster on Durable Objects **[V-src/docs]**: four
  SQLite-backed DO classes (`ClusterEntity`, `ClusterWorkflow`, `ClusterDurableQueue`,
  `ClusterSingleton`), one DO per entity, `CloudflareCluster.DurableObjectSqlClient` for per-entity
  storage, `CloudflareWorkflowEngine` for durable workflows. `AlchemyCloudflareCluster.make({ entities,
  layer })` registers DO classes, bindings and migrations under Alchemy v2; Wrangler path uses
  `CloudflareDurableObjects.setInitializer`.
- README, verbatim: **"This package is experimental. Its APIs may change in patch releases."** and
  **"The live deployment smoke has not yet been verified."** Also: DO init must finish within 15 s;
  singletons/`ClusterCron` fire only when a Cron Trigger wakes them; no stream asks with future
  `DeliverAt` **[docs]**.

**Verdict [inferred]: skip.** Artifacts is CRUD + storage + auth; nothing needs per-entity serialized
state, sharding or durable workflows. Cluster adds four DO classes and an experimental package for no
feature. Use D1/R2 and plain Cron Triggers. Revisit for live collaboration/presence, durable publish
pipelines, or stateful MCP sessions.

---

## 6. MCP server endpoint in Effect 4 (optional)

`McpServer` exists in **`effect/ai`** (not a separate `@effect/ai` v4 package). Its exports include
`layerHttp`, `layerHttpRequestScoped`, `layerStdio`, `toolkit`, `registerToolkit`, `resource`,
`prompt` and `elicit` **[V-src]**.

Transport on Workers **[V-src JSDoc]**:
- **`layerHttp`**: one long-lived server, stateful sessions in isolate memory (`maxSessions`, LRU).
  Workers isolates aren't sticky, so sessions break across isolates **[inferred]**.
- **`layerHttpRequestScoped`**: documented "for serverless hosts such as Cloudflare Workers"; each POST
  runs its own server in the request scope. **Only sessionless protocols**: of `v2026_07_28,
  v2025_11_25, v2025_06_18, v2025_03_26, v2024_11_05`, only `McpProtocol.v2026_07_28` is stateless; a
  sessionful one fails layer build with `IllegalArgumentError`.
- **Risk:** which MCP clients speak `2026-07-28` today is **[unverified]**.
- **Auth:** a tool's declared `dependencies: [CurrentUser]` become `HttpRouter.Request` markers that
  `HttpRouter.middleware<{ provides: CurrentUser }>()` satisfies. Without the declaration you get
  `missingEffectContext` **[V-tc]**.

`src/mcp.ts` **[V-tc]**:
```ts
import { Effect, Layer, Schema } from "effect"
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { getAuth } from "./auth.ts"
import { CurrentUser } from "./api.ts"
import { Db } from "./db.ts"
import { artifact } from "./schema.ts"

const PublishArtifact = Tool.make("publish_artifact", {
  description: "Publish an HTML or Markdown artifact and return its id",
  parameters: Schema.Struct({ title: Schema.String, kind: Schema.Literals(["html", "markdown"]), body: Schema.String }),
  success: Schema.Struct({ id: Schema.String }),
  dependencies: [CurrentUser] // request-level service, provided by McpAuth below
})
const ArtifactTools = Toolkit.make(PublishArtifact)

const ArtifactToolsLive = ArtifactTools.toLayer(Effect.gen(function*() {
  const db = yield* Db
  return ArtifactTools.of({
    publish_artifact: Effect.fn("publish_artifact")(function*({ title, kind }) {
      const user = yield* CurrentUser
      const id = crypto.randomUUID()
      yield* db.insert(artifact).values({ id, ownerId: user.id, title, kind, createdAt: new Date() }).pipe(Effect.orDie)
      return { id }
    })
  })
}))

const McpAuth = HttpRouter.middleware<{ provides: CurrentUser }>()((httpEffect) =>
  Effect.gen(function*() {
    const req = yield* HttpServerRequest.HttpServerRequest
    const key = (req.headers["authorization"] ?? "").replace(/^Bearer /i, "")
    const res = yield* Effect.promise(() => getAuth().api.verifyApiKey({ body: { key } }))
    if (!res.valid || !res.key) return HttpServerResponse.text("unauthorized", { status: 401 })
    return yield* Effect.provideService(httpEffect, CurrentUser, CurrentUser.of({ id: res.key.referenceId, via: "apiKey" }))
  })
)

export const McpLive = McpServer.layerHttpRequestScoped({
  name: "artifacts",
  version: "0.1.0",
  path: "/mcp",
  protocols: [McpProtocol.v2026_07_28],
  registrations: McpServer.toolkit(ArtifactTools).pipe(Layer.provide(ArtifactToolsLive))
}).pipe(Layer.provide(McpAuth.layer))
```
Notes: a function passed to `HttpRouter.middleware` must be a plain arrow, not `Effect.fn`
(`effectFnImplicitAny` + overload mismatch) **[V-tc]**. `allowedOrigins` rejects unlisted browser
`Origin`s; Origin-less agent clients pass **[docs]**.

**Recommendation [inferred]:** HttpApi (plus a generated `HttpApiClient` for the CLI) is the primary
publish path; MCP is an add-on behind API-key auth, with `@better-auth/oauth-provider` later for OAuth
discovery. If clients lack `2026-07-28`: (a) `layerHttp` with a sessionful revision, accepting session
loss across isolates, or (b) pin MCP to a Durable Object (where a DO/Cluster would earn its place).

---

## Open items / not verified
- Runtime in workerd (no miniflare/`wrangler dev` run; `workerd` export-condition bundling untested).
- Better Auth at module top level vs. lazy (lazy recommended; typecheck-only).
- Whether `wrangler d1 migrations apply` reads drizzle-kit 1.0 folders (moot if Alchemy applies).
- MCP client support for protocol `2026-07-28`.
