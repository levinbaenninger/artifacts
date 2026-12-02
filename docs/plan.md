# artifacts: implementation plan

Provider-neutral artifact host. Any agent publishes HTML or Markdown over HTTP with an API key; the owner views,
versions and shares it. This plan replaces `docs/research/design-draft.md`. The write path and the read models
of `apps/api` have since moved onto a domain model: [plan-domain.md](plan-domain.md) supersedes §2 (the `apps/api` and
`packages/domain` files), §5, §6 and the api Worker of §7, and each of those sections says so. Evidence for every `S<n>` reference is in
[research/runtime-spike-evidence.md](research/runtime-spike-evidence.md); the spike ran the whole risky path in local workerd under `alchemy dev`.

## 1. Spike findings this plan relies on

| id | finding | status |
|---|---|---|
| S1 | `alchemy dev` runs with an empty HOME and no Cloudflare env. State is picked by mode: `AlchemyContext.dev ? Alchemy.localState() : Cloudflare.state()`. Deploy/plan without credentials fails naming `CLOUDFLARE_ACCOUNT_ID`. | run |
| S2 | api learns the web origin from the forwarded request: Better Auth `baseURL: { allowedHosts, protocol }`. OAuth `redirect_uri` came out as the web origin. Every direct `auth.api.*` call must pass `headers`. | run (dev) |
| S3 | (The api no longer imports it; see plan-domain.md §6.) `import { env } from "cloudflare:workers"` holds exactly the Worker's `env` props plus five `ALCHEMY_*` vars. `D1.Database({ migrations })` applies drizzle-kit 1.0 folders, tracked in `__alchemy_migrations`. New migrations apply on the next plan (restart), not on file save. | run |
| S4 | `oAuthProxy` needs a secret shared between prod and every preview, and that secret can mint prod sessions. Not used. | source |
| S5 | Cookie is `better-auth.session_token` on http and `__Secure-better-auth.session_token` on https; with a dynamic baseURL `protocol` must be explicit. One bearer scheme is enough: no header decodes to an empty credential. | run |
| S6 | R2 put, then one `env.DB.batch` (INSERT…SELECT `latest_version + 1`, UPDATE…RETURNING) gave 5 concurrent publishes 5 distinct contiguous versions. `drizzle-orm/effect-d1` reads work. Content Worker served the object; bad or expired signature → 403. | run |
| S7 | `@better-auth/api-key` defaults to 10 requests per day per key. The limit must be set explicitly. | run |
| S8 | `Cloudflare.Website.Vite` gives one dev origin for SPA, HMR and `/api/*` (front-door → service binding). `dev: { port, strictPort }` pins ports. | run |
| S9 | pnpm needs `allowBuilds: { workerd: true }`. Api bundle ≈ 410 KB gzip. | run |
| S10 | The contract in §4 typechecks and returns the stated status codes in-process. | run |

Not verified (needs a Cloudflare account or was out of scope): `alchemy deploy`, `Cloudflare.state()` bootstrap, a
deployed service binding to a `workersDev: false` Worker, the Vite production build inside deploy, workerd on
linux-x64, real GitHub OAuth, `effect/ui` at runtime, workspace imports inside a bundled Worker. Units U1, U2 and U4
each start by proving their unverified item.

## 2. Repo layout

> Superseded for `apps/api` and `packages/domain` by [plan-domain.md §3](plan-domain.md#3-layout).

```
artifacts/
├─ alchemy.run.ts               # the only infra file (§7)
├─ package.json                 # scripts: dev, check, test, smoke; devEngines pnpm 12.25.1
├─ pnpm-workspace.yaml          # catalog (§3), allowBuilds: { workerd: true }  [S9]
├─ vite.config.ts               # Vite+ root: lint (Effect preset), fmt, staged, run.tasks
├─ tsconfig.base.json           # strict, exactOptionalPropertyTypes, @effect/language-service plugin (diagnostics: false)
├─ apps/
│  ├─ web/                      # Effect UI SPA. index.html, vite.config.ts, src/, public/llms.txt
│  │  └─ front-door.ts          # /api/* -> env.API, else env.ASSETS  (path is relative to rootDir) [S8]
│  ├─ api/
│  │  ├─ src/worker.ts          # module-scope HttpRouter.toWebHandler, sync scheduler [S3]
│  │  ├─ src/auth.ts            # lazy betterAuth(env); src/auth.cli.ts only for `auth generate`
│  │  ├─ src/db/schema.ts, src/db/auth-schema.ts (generated), src/db/Db.ts (effect-d1 service)
│  │  ├─ src/handlers/*.ts      # one file per HttpApi group; src/Publisher.ts (R2 + batch, §6)
│  │  ├─ drizzle.config.ts
│  │  └─ migrations/            # drizzle-kit output, committed, applied by Alchemy [S3]
│  └─ content/src/worker.ts     # verify signature, read R2, render Markdown, strict headers. No D1.
├─ packages/
│  ├─ domain/src/               # Api.ts (§4), Policy.ts (§5), ContentUrl.ts (§6), index.ts. No Cloudflare, no DOM.
│  └─ cli/                      # `artifacts` binary (§9), built with `vp pack`
├─ scripts/smoke.ts             # end-to-end assertions against a running stage (U1)
├─ docs/agents.md, docs/adr/0001-scope.md   # ADR: no Cluster, no MCP in v1, no oAuthProxy [S4]
└─ .github/workflows/ci.yml, deploy.yml
```

Internal packages export source: `"exports": { ".": "./src/index.ts" }`, consumed as `workspace:*`.
`.gitignore` must list `.alchemy/` (local state holds secrets in plain JSON, S1).

## 3. Pinned versions (exact, in the pnpm catalog)

| package | version |
|---|---|
| vite-plus / vite | 1.8.0 / `npm:@voidzero-dev/vite-plus-core@8.3.8001` |
| typescript, @effect/tsgo | 7.0.2, 0.74.1 (pin with vite-plus; the support matrix is exact) |
| effect, @effect/platform-node, @effect/sql-d1 | 4.2.0 |
| alchemy, @alchemy.run/cloudflare, @alchemy.run/github | 2.0.0-beta.87 |
| drizzle-orm, drizzle-kit | 1.0.0-rc.6 |
| better-auth, @better-auth/api-key, @better-auth/drizzle-adapter, `auth` (CLI, via `pnpm dlx`) | 1.7.29 |
| @cloudflare/workers-types | 5.20261129.1 |
| tailwindcss, @tailwindcss/vite | 4.3.5 |
| shadcn (CLI, effectcn registry only) | 4.23.1 |
| marked (content Worker) | newest at install, added with `pnpm add -E` |
| CI | `voidzero-dev/setup-vp@v1.22.0`, `actions/checkout@v5`, Node 24 |

Not used: `@alchemy.run/drizzle` (pins drizzle rc.5), `@alchemy.run/better-auth` (own database and config),
React, `oAuthProxy`, Effect Cluster ([ADR 0002](adr/0002-domain-hosting.md)), MCP, and `@effect/sql-d1` (since
plan-domain.md). `@alchemy.run/domain` 2.0.0-beta.87 moves with the other `@alchemy.run/*` pins.

## 4. Frozen contract: `packages/domain/src/Api.ts`

Lives in `packages/domain/src/Api.ts` (S10). Changing it after U0 needs a PR of its own.

```ts
import { Context, Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, HttpApiSecurity } from "effect/http-api"

export const ArtifactId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{16}$/)).pipe(Schema.brand("ArtifactId"))
export type ArtifactId = typeof ArtifactId.Type
export const UserId = Schema.String.check(Schema.isMinLength(1)).pipe(Schema.brand("UserId"))
export type UserId = typeof UserId.Type
export const Version = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("Version"))
export type Version = typeof Version.Type
export const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)).pipe(Schema.brand("Sha256"))
export type Sha256 = typeof Sha256.Type
export const Kind = Schema.Literals(["html", "markdown"])
export type Kind = typeof Kind.Type
export const Visibility = Schema.Literals(["private", "link"])
export type Visibility = typeof Visibility.Type

/** Cap on `content`: UTF-16 length in the schema (400), UTF-8 bytes in the handler (413). */
export const MAX_CONTENT_BYTES = 5 * 1024 * 1024
export const Content = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CONTENT_BYTES))
export const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))
export const Source = Schema.String.check(Schema.isMaxLength(64)) // free text: "claude-code", "codex", ...
const EpochMillis = Schema.Int

export class Artifact extends Schema.Class<Artifact>("Artifact")({
  id: ArtifactId, ownerId: UserId, title: Title, kind: Kind, visibility: Visibility,
  latestVersion: Version, createdAt: EpochMillis, updatedAt: EpochMillis,
}) {}
export class ArtifactVersion extends Schema.Class<ArtifactVersion>("ArtifactVersion")({
  version: Version, sha256: Sha256, sizeBytes: Schema.Int, source: Schema.NullOr(Source), createdAt: EpochMillis,
}) {}
/** Signed, short-lived URL on the content origin. Never store it; re-fetch the view. */
export class ContentLink extends Schema.Class<ContentLink>("ContentLink")({
  version: Version, url: Schema.String, expiresAt: EpochMillis,
}) {}
export class ArtifactView extends Schema.Class<ArtifactView>("ArtifactView")({
  artifact: Artifact, versions: Schema.Array(ArtifactVersion) /* newest first */, content: ContentLink,
}) {}
/** What an anonymous holder of a share link sees: no ownerId, no history. */
export class ShareView extends Schema.Class<ShareView>("ShareView")({
  id: ArtifactId, title: Title, kind: Kind, latestVersion: Version, updatedAt: EpochMillis, content: ContentLink,
}) {}
export class Me extends Schema.Class<Me>("Me")({
  id: UserId, email: Schema.String, name: Schema.String, via: Schema.Literals(["session", "apiKey"]),
}) {}
/** Public, so the SPA can render the right sign-in form. */
export class AppConfig extends Schema.Class<AppConfig>("AppConfig")({
  authMethods: Schema.Array(Schema.Literals(["password", "github"])), signUpOpen: Schema.Boolean,
}) {}

export const CreateArtifact = Schema.Struct({
  title: Title, kind: Kind, content: Content,
  visibility: Schema.optionalKey(Visibility), // default "private"
  source: Schema.optionalKey(Source),
})
export const PublishVersion = Schema.Struct({
  content: Content, title: Schema.optionalKey(Title), source: Schema.optionalKey(Source),
})
export const UpdateArtifact = Schema.Struct({
  title: Schema.optionalKey(Title), visibility: Schema.optionalKey(Visibility),
})
const VersionQuery = Schema.Struct({ version: Schema.optionalKey(Schema.NumberFromString.pipe(Schema.decodeTo(Version))) })

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", { message: Schema.String }, { httpApiStatus: 401 }) {}
/** Also returned when the artifact exists but the caller may not see it. */
export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()("ArtifactNotFound", { id: ArtifactId }, { httpApiStatus: 404 }) {}
export class VersionNotFound extends Schema.TaggedError<VersionNotFound>()("VersionNotFound", { id: ArtifactId, version: Version }, { httpApiStatus: 404 }) {}
export class PublishConflict extends Schema.TaggedError<PublishConflict>()("PublishConflict", { id: ArtifactId }, { httpApiStatus: 409 }) {}
export class ContentTooLarge extends Schema.TaggedError<ContentTooLarge>()("ContentTooLarge", { maxBytes: Schema.Int, actualBytes: Schema.Int }, { httpApiStatus: 413 }) {}

export class CurrentUser extends Context.Service<CurrentUser, {
  readonly id: UserId; readonly email: string; readonly name: string; readonly via: "session" | "apiKey"
}>()("artifacts/CurrentUser") {}

/** One scheme. `Bearer art_…` is an API key; anything else (cookie, session bearer, nothing) goes to getSession. [S5] */
export class Authentication extends HttpApiMiddleware.Service<Authentication, { provides: CurrentUser; requires: never }>()(
  "artifacts/Authentication",
  { security: { bearer: HttpApiSecurity.bearer }, error: Unauthorized },
) {}

const idParam = { id: ArtifactId }

export class AccountGroup extends HttpApiGroup.make("account")
  .add(HttpApiEndpoint.get("me", "/me", { success: Me }))
  .middleware(Authentication) {}

/** Owner-only. A non-owner gets ArtifactNotFound, whatever the visibility. */
export class ArtifactsGroup extends HttpApiGroup.make("artifacts")
  .add(
    HttpApiEndpoint.get("list", "/artifacts", { success: Schema.Array(Artifact) }), // newest first, max 200
    HttpApiEndpoint.post("create", "/artifacts", {
      payload: CreateArtifact, success: ArtifactView.pipe(HttpApiSchema.status(201)), error: ContentTooLarge,
    }),
    HttpApiEndpoint.get("get", "/artifacts/:id", {
      params: idParam, query: VersionQuery, success: ArtifactView, error: [ArtifactNotFound, VersionNotFound],
    }),
    HttpApiEndpoint.post("publishVersion", "/artifacts/:id/versions", {
      params: idParam, payload: PublishVersion, success: ArtifactView.pipe(HttpApiSchema.status(201)),
      error: [ArtifactNotFound, ContentTooLarge, PublishConflict],
    }),
    HttpApiEndpoint.patch("update", "/artifacts/:id", {
      params: idParam, payload: UpdateArtifact, success: ArtifactView, error: ArtifactNotFound,
    }),
    HttpApiEndpoint.delete("remove", "/artifacts/:id", {
      params: idParam, success: HttpApiSchema.NoContent, error: ArtifactNotFound,
    }),
  )
  .middleware(Authentication) {}

/** No auth. Answers only for visibility "link"; everything else is ArtifactNotFound. */
export class ShareGroup extends HttpApiGroup.make("share").add(
  HttpApiEndpoint.get("get", "/share/:id", {
    params: idParam, query: VersionQuery, success: ShareView, error: [ArtifactNotFound, VersionNotFound],
  }),
) {}
/** No auth. */
export class MetaGroup extends HttpApiGroup.make("meta").add(HttpApiEndpoint.get("config", "/config", { success: AppConfig })) {}

export class Api extends HttpApi.make("artifacts").add(AccountGroup, ArtifactsGroup, ShareGroup, MetaGroup).prefix("/api") {}
```

Observed (S10): schema failures (bad id, `version=0`, empty title) are 400 with an empty body; tagged errors are JSON
`{"_tag": …}`. `kind` is fixed at creation. API keys are managed through Better Auth's own `/api/auth/api-key/*`
routes from the SPA, not through this contract.

## 5. Access policy: `packages/domain/src/Policy.ts`

> Superseded: `Policy.ts` is deleted. The `Artifact` aggregate's `decide` and each view's `validate` decide access,
> with the same answer: anything the caller may not see is `ArtifactNotFound` (plan-domain.md §4).

```ts
import type { Artifact, UserId } from "./Api.ts"

export type Viewer = { readonly _tag: "Anonymous" } | { readonly _tag: "User"; readonly id: UserId }
type Subject = Pick<Artifact, "ownerId" | "visibility">

export const isOwner = (a: Subject, v: Viewer): boolean => v._tag === "User" && v.id === a.ownerId
/** May read title, kind and content. */
export const canView = (a: Subject, v: Viewer): boolean => isOwner(a, v) || a.visibility === "link"
/** May publish versions, rename, change visibility, delete, and see history. */
export const canEdit = (a: Subject, v: Viewer): boolean => isOwner(a, v)
```

`artifacts.*` handlers require `canEdit`; `share.get` requires `canView(a, { _tag: "Anonymous" })`. A failed check is
always `ArtifactNotFound`, so the API never reveals that an id exists. Unit test: the full 2×2×2 truth table.

## 6. Storage

> Superseded in part. `artifact_version` is gone, and `artifact` is the `Library` projection's table (with
> `last_seq`, without the foreign key to `user`). "R2 first, then one batch" is now R2 first, then one command; the
> aggregate numbers versions, so S6 no longer applies. The R2 key and the signed URL below are unchanged.

### Drizzle schema: `apps/api/src/db/schema.ts`

```ts
import { defineRelations } from "drizzle-orm"
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"
import * as authSchema from "./auth-schema.ts" // `pnpm dlx auth@1.7.29 generate --config src/auth.cli.ts --output src/db/auth-schema.ts -y`

export const artifact = sqliteTable("artifact", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => authSchema.user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["html", "markdown"] }).notNull(),
  visibility: text("visibility", { enum: ["private", "link"] }).notNull().default("private"),
  latestVersion: integer("latest_version").notNull().default(0), // 0 only inside the create batch
  createdAt: integer("created_at").notNull(), // epoch millis
  updatedAt: integer("updated_at").notNull(),
}, (t) => [index("artifact_owner_updated_idx").on(t.ownerId, t.updatedAt)])

export const artifactVersion = sqliteTable("artifact_version", {
  artifactId: text("artifact_id").notNull().references(() => artifact.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  sha256: text("sha256").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  source: text("source"),
  createdAt: integer("created_at").notNull(),
}, (t) => [primaryKey({ columns: [t.artifactId, t.version] })])

export const { authRelations, ...authTables } = authSchema // user, session, account, verification, apikey
export const relations = { ...defineRelations({ artifact, artifactVersion, ...authTables }), ...authRelations }
```

One D1 database holds the auth and app tables; drizzle-kit is the only migration author. `drizzle.config.ts` lists
both `schema.ts` and `auth-schema.ts`: drizzle-kit only picks up top-level table exports, and the destructured
`authTables` above hides the auth tables (with `schema.ts` alone the init migration had no `user` table). Better Auth uses
`drizzle-orm/d1` + `@better-auth/drizzle-adapter/relations-v2` with `schema: authTables`; app reads use
`drizzle-orm/effect-d1` (both ran in the spike, S6).

### Publish: R2 first, then one batch

R2 key: `artifacts/<artifactId>/<sha256>`, where `sha256` is the lowercase hex digest of the UTF-8 content bytes.
The key is content-addressed inside the artifact, so a retried put is a no-op and delete is one prefix.

1. Check `TextEncoder` byte length against `MAX_CONTENT_BYTES` → `ContentTooLarge`.
2. `publishVersion` only: read the artifact and require `canEdit` → `ArtifactNotFound`. (`create` mints the id:
   16 chars of `[a-z0-9]` from `crypto.getRandomValues`.)
3. `env.BUCKET.put(key, bytes, { httpMetadata: { contentType } })`.
4. One `env.DB.batch([...])` (a D1 transaction; raw prepared statements, the shape proven in S6):

```sql
-- create only:
INSERT INTO artifact (id, owner_id, title, kind, visibility, latest_version, created_at, updated_at)
  VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6);
-- both:
INSERT INTO artifact_version (artifact_id, version, sha256, size_bytes, source, created_at)
  SELECT id, latest_version + 1, ?2, ?3, ?4, ?5 FROM artifact WHERE id = ?1 AND owner_id = ?6;
UPDATE artifact SET latest_version = latest_version + 1, updated_at = ?2, title = COALESCE(?3, title)
  WHERE id = ?1 AND owner_id = ?4 RETURNING latest_version;
```

`RETURNING` yields the new version. No row back → `ArtifactNotFound` (deleted meanwhile). A primary-key violation on
`(artifact_id, version)` → `PublishConflict`; the client may retry. A failed batch leaves at most one unreferenced R2
object. `remove`: delete the artifact row (versions cascade), then list and delete the `artifacts/<id>/` prefix.

### Signed content URL: `packages/domain/src/ContentUrl.ts`

```
GET {CONTENT_URL}/a/{artifactId}/{version}?k={kind}&h={sha256}&e={expUnixSeconds}&s={sig}
sig = base64url( HMAC-SHA256( CONTENT_SIGNING_KEY, "v1\n{artifactId}\n{version}\n{kind}\n{sha256}\n{exp}" ) )
```

`sign(key, claims): Promise<string>` and `verify(key, url, nowSeconds): Promise<Claims | "malformed" | "forbidden">`,
WebCrypto only, verification through `crypto.subtle.verify`. TTL 600 s. api signs; content verifies and never reads
D1. Content Worker: malformed → 400, bad or expired signature → 403, missing object or tombstone → 404, else 200. `html` is
served as stored; `markdown` is rendered with `marked` into a small styled page. Headers on every 200:
`Content-Security-Policy: sandbox allow-scripts allow-popups allow-forms allow-modals` (each document gets an opaque
origin, so artifacts cannot read each other's storage), `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer` (the signed URL must not leak to CDNs), `X-Robots-Tag: noindex`,
`Cache-Control: private, no-store` (a delete takes effect at once: no browser reuses a response). It never sets a
cookie. A deleted artifact's R2 tombstone (`artifacts/<id>/.deleted`, written before its bytes are swept and never
removed) makes every content URL for it 404, even for bytes an in-flight publish stores again after the sweep. The web viewer embeds the URL in
`<iframe sandbox="allow-scripts allow-popups allow-forms allow-modals">`.

## 7. Infra: `alchemy.run.ts` and per-stage config

> Superseded for the api Worker: it is a class (`apps/api/src/ApiWorker.ts`) with its resources and `env` in
> `apps/api/src/Resources.ts`, and the stack registers `DomainCloudflare.providers()` (plan-domain.md §7). The
> per-stage table below still holds.

```ts
const state = Layer.unwrap(Effect.map(Alchemy.AlchemyContext, (c) => (c.dev ? Alchemy.localState() : Cloudflare.state()))) // S1

export default Alchemy.Stack("artifacts", { providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()), state },
  Effect.gen(function* () {
    const { stage } = yield* Stack
    const { dev } = yield* Alchemy.AlchemyContext
    const prod = stage === "prod"
    const webName = `artifacts-${stage.replaceAll("_", "-")}-web`           // deterministic: breaks the web<->api cycle (S2)
    const db = yield* Cloudflare.D1.Database("Db", { migrations: "./apps/api/migrations" })      // S3
    const bucket = yield* Cloudflare.R2.Bucket("Bucket", { forceDestroy: !prod })
    const authSecret = yield* Alchemy.Random("AuthSecret")
    const signingKey = yield* Alchemy.Random("ContentSigningKey")
    const content = yield* Cloudflare.Worker("Content", {
      main: "./apps/content/src/worker.ts", dev: { port: 8789, strictPort: true },
      env: { BUCKET: bucket, CONTENT_SIGNING_KEY: signingKey.text },
    })
    const api = yield* Cloudflare.Worker("Api", {
      main: "./apps/api/src/worker.ts", workersDev: false, dev: { port: 8788, strictPort: true },
      env: {
        DB: db, BUCKET: bucket, BETTER_AUTH_SECRET: authSecret.text, CONTENT_SIGNING_KEY: signingKey.text,
        CONTENT_URL: content.url.as<string>(),
        AUTH_PROTOCOL: dev ? "http" : "https",                                                    // S5
        AUTH_ALLOWED_HOSTS: dev ? "localhost:*,127.0.0.1:*" : `${webName}.${CLOUDFLARE_WORKERS_SUBDOMAIN}.workers.dev`, // S2
        AUTH_MODE: prod ? "github" : "password",                                                  // S4
        SIGNUP_ALLOWED_EMAILS: Config.String("SIGNUP_ALLOWED_EMAILS").pipe(Config.withDefault(dev ? "*" : "")), // "*" = open
        ...(prod ? { GITHUB_CLIENT_ID: Config.Redacted("GH_OAUTH_CLIENT_ID"), GITHUB_CLIENT_SECRET: Config.Redacted("GH_OAUTH_CLIENT_SECRET") } : {}),
      },
    })
    const web = yield* Cloudflare.Website.Vite("Web", {
      name: webName, rootDir: "./apps/web", main: "front-door.ts", dev: { port: 8787, strictPort: true },
      assets: { notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*"] },
      env: { API: api },
    })
    // In GitHub Actions on a PR: GitHub.Comment("preview-comment", { …, body: Output.interpolate`Preview: ${web.url}` })
    return { web: web.url, content: content.url, stage }
  }))
```

Everything above except `GitHub.*`, `forceDestroy` and the `Config.*` entries ran in the spike; those three
typecheck against beta.87 and effect 4.2.

| | dev (`alchemy dev`, stage `dev_$USER`) | `pr-<n>` | `prod` |
|---|---|---|---|
| state store | `.alchemy/state` (local) | `Cloudflare.state()` | `Cloudflare.state()` |
| Cloudflare credentials | none (S1) | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | same |
| `BETTER_AUTH_SECRET`, `CONTENT_SIGNING_KEY` | `Alchemy.Random`, per stage | same | same |
| sign-in | email + password | email + password | GitHub OAuth only |
| sign-up | open (`SIGNUP_ALLOWED_EMAILS` defaults to `*`) | only emails in `SIGNUP_ALLOWED_EMAILS`, and only with the `SIGNUP_INVITE_CODE` invite as the `x-invite-code` header (emails are never verified); unset = closed | only emails in `SIGNUP_ALLOWED_EMAILS`; unset = closed (orchestrator decision: an open host for arbitrary HTML invites abuse) |
| GitHub OAuth secrets | none | none | `GH_OAUTH_CLIENT_ID`, `GH_OAUTH_CLIENT_SECRET` |
| web host | `localhost:8787` | `artifacts-pr-<n>-web.<sub>.workers.dev` | `artifacts-prod-web.<sub>.workers.dev` |
| api reachable from | `localhost:8788` (dev only) | service binding only | service binding only |
| R2 `forceDestroy` | true | true | false |

Better Auth config in `apps/api/src/auth.ts`: `baseURL: { allowedHosts: AUTH_ALLOWED_HOSTS.split(","), protocol:
AUTH_PROTOCOL }`; `emailAndPassword.enabled` and `socialProviders.github` by `AUTH_MODE`; a
`databaseHooks.user.create.before` hook enforcing `SIGNUP_ALLOWED_EMAILS` (`*` is open, a comma-separated list admits
those emails, empty is closed) and, where `SIGNUP_INVITE_CODE` is bound, the `x-invite-code` header (checked first).
It throws `APIError("FORBIDDEN", { code: "INVITE_REQUIRED" | "SIGNUP_CLOSED" })`: returning `false` works
but surfaces as a generic `400 FAILED_TO_CREATE_USER`. Both ran under `alchemy dev` (U1);
`plugins: [bearer(), apiKey({ defaultPrefix: "art_", rateLimit: { enabled: true, timeWindow: 60_000, maxRequests:
120 } })]` (S7). The middleware passes request headers to both `getSession` and `verifyApiKey` (S2).

The prod GitHub OAuth app's callback URL is `https://artifacts-prod-web.<sub>.workers.dev/api/auth/callback/github`.
The name is deterministic, so the user can create the OAuth app before the first prod deploy.

## 8. CI and deploy

`ci.yml` (every push and PR, forks included; needs no secrets):
1. `actions/checkout@v5`, `voidzero-dev/setup-vp@v1.22.0` with `node-version: '24'`, `cache: true`.
2. `vp run check` → task `effect-tsgo vp check`. Bare `vp check` fails on the Effect preset; AGENTS.md says so.
3. `vp test`, then `vp run -r build`.
4. Migration drift: `pnpm --filter @artifacts/api exec drizzle-kit generate`, then fail if
   `git status --porcelain apps/api/migrations` prints anything.
5. Job `e2e`: `pnpm exec alchemy dev --stage dev_ci --no-input &`, wait for `http://localhost:8787/api/config`,
   `node scripts/smoke.ts http://localhost:8787`. Works without an account (S1); linux workerd is unverified.

`deploy.yml`:
- Triggers: push to `main`; `pull_request` (opened, reopened, synchronize, closed).
  `concurrency` one group per stage (`deploy-pr-<n>` for every PR event, `deploy-prod` for main), no cancel.
- `STAGE` = `pr-<number>` on PRs, `prod` on main.
- Every PR job has `if: github.event.pull_request.head.repo.full_name == github.repository`: fork PRs get no deploy.
- deploy job: setup as above, `pnpm exec alchemy provider check-env`, export `PULL_REQUEST` only when non-empty,
  `pnpm exec alchemy deploy --stage "$STAGE" --yes --no-input`. `permissions: contents: read, pull-requests: write`.
- cleanup job (PR closed): refuse when `STAGE` is `prod`, then `pnpm exec alchemy destroy --stage "$STAGE" --yes --no-input`.
- Env: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GITHUB_TOKEN`; `SIGNUP_ALLOWED_EMAILS` from `vars`;
  `GH_OAUTH_CLIENT_ID` / `GH_OAUTH_CLIENT_SECRET` only on the main-branch job.
- One-time, by the user: `alchemy state bootstrap` with their own profile, then add the two Cloudflare secrets (token
  scopes: Workers Scripts, D1, R2, Account Settings, Secrets Store write) and the two OAuth secrets.

## 9. CLI: `packages/cli` (`artifacts`)

Built on `effect/cli` and `HttpApiClient.make(Api)` from `@artifacts/domain`, with the token as a bearer header.
- `login [--url <web url>]`: reads a pasted API key from stdin or a prompt, calls `account.me` to check it, stores
  `{ url, token }` in `~/.config/artifacts/config.json` (mode 0600). No browser or device flow.
- `publish <file> [--id <id>] [--title <t>] [--kind html|markdown] [--visibility private|link] [--source <s>]`:
  without `--id` calls `create`, with it `publishVersion`. Kind defaults from the extension (`.md`, `.markdown` →
  markdown). Prints the id, version and `{url}/a/{id}`, plus `{url}/s/{id}` when visibility is `link`.
- `list`: id, title, kind, visibility, latest version, updated.
- `open <id> [--print]`: opens `{url}/a/{id}` in the browser, or only prints it.

`ARTIFACTS_URL` and `ARTIFACTS_TOKEN` override the file. Errors print the tag and status; exit code 1.
`docs/agents.md` and `apps/web/public/llms.txt` carry the same content: the curl recipe for `POST /api/artifacts`
and the CLI commands.

## 10. Build sequence

Each unit is done only when its checks pass as written. A check that cannot be run is reported as not run.

**U0. Scaffold, tooling, contract (blocks everything).** `vp create vite:monorepo`, catalog from §3, root
`vite.config.ts` with the Effect preset, `packages/domain` (§4, §5, §6 `ContentUrl.ts`), `ci.yml` steps 1–4, git repo.
- `vp run check` exits 0; `effect-tsgo` reports a deliberately floated Effect in a scratch file (then remove it).
- `vp test`: policy truth table; `ContentUrl` round trip, one flipped character in each field → `forbidden`, expiry →
  `forbidden`, garbage → `malformed`; the contract status table of S10 as a vitest (port `contract/check.ts`).
- `ci.yml` is green on a PR.

**U1. Infra, api, content (worktree A).** First step: `alchemy dev` boots with a Worker that imports
`@artifacts/domain` (workspace imports in a bundle are unverified). Then §6, §7, handlers, `scripts/smoke.ts`.
- With an empty HOME and no Cloudflare env, `alchemy dev --no-input` reaches `Done` and `smoke.ts` passes all of:
  sign up and sign in; `GET /api/me` by cookie is `via: "session"`; create an API key; `GET /api/me` by key is
  `via: "apiKey"`; 15 calls with one key all succeed (S7); publish HTML and Markdown; a second publish is version 2;
  5 concurrent publishes give 5 distinct contiguous versions; the content URL returns 200 with the exact HTML body and,
  for Markdown, rendered HTML; the response has the §6 headers and no `Set-Cookie`; tampered, expired and unsigned URLs
  → 403 or 400; a second user gets 404 on `artifacts.get`, `publishVersion`, `update`, `remove` and on `share.get`
  for a private artifact; after `visibility: "link"` an anonymous `share.get` is 200 and carries no `ownerId`;
  6 MiB of UTF-8 content (3 Mi two-byte characters, under the schema's UTF-16 length cap) → 413, while 6 MiB of
  ASCII → 400 from the schema; `remove` → 204 and the old content URL → 404; `Origin: https://evil.example` on sign-in → 403.
- Unit tests for `Publisher` SQL against the dev D1 are part of smoke; no mocked D1. (Since plan-domain.md: the
  model has stories, and `apps/api/test/PublicApi.test.ts` runs the public handlers over it in memory.)

**U2. Web (worktree B, parallel with U1).** First step: an `effect/ui` component mounts and renders inside
`Website.Vite` dev (unverified at runtime); if it cannot, stop and report before building pages. Routes: `/sign-in`
(form chosen from `meta.config`), `/` (list), `/a/:id` (owner view: iframe, version picker, rename, visibility
toggle, copy share link, delete), `/s/:id` (public share view), `/settings/keys` (Better Auth `apiKeyClient`:
create, show once, list, revoke). Data only through the typed client from `@artifacts/domain`. effectcn components
with imports rewritten from `@effect/ui-kit` to `effect/ui/kit`; Tailwind v4.
- Against U1 under `alchemy dev`, in a real browser: sign up, create a key, see an artifact published by the CLI or
  curl in the list, open it and see its content inside the sandboxed iframe, switch versions, toggle to `link`, open
  `/s/:id` in a private window and see the content, revoke the key and get 401 with it.
- `document.cookie` read from inside the artifact iframe is empty, and the iframe origin differs from the app origin.

**U3. CLI and agent docs (after U0; needs U1 to verify).**
- Vitest: each command against the in-process handler from U0 (no network).
- Against `alchemy dev`: `artifacts login`, `publish page.html`, `publish notes.md --id <id>`, `list`,
  `open <id> --print` print the expected ids and URLs; a wrong token exits 1 naming `Unauthorized`.
- The curl recipe in `docs/agents.md`, pasted unchanged with a real key, publishes an artifact.

**U4. Deploy workflow and e2e in CI (after U1).** `ci.yml` job `e2e`, `deploy.yml`, PR comment.
- `actionlint` reports nothing; the `e2e` job is green in GitHub Actions (this is the linux workerd check).
- A PR from a fork shows the deploy job skipped.
- Blocked on the user's secrets and `alchemy state bootstrap`: a same-repo PR deploys `pr-<n>`, comments the URL,
  and `smoke.ts` passes against it with an allow-listed email; closing the PR destroys the stage; a push to `main`
  deploys `prod`, GitHub sign-in works, and the session cookie is `__Secure-better-auth.session_token` (S5). Until
  the secrets exist, report these as not run.

Order: U0 → (U1 ‖ U2) → U3 → U4. Merge U1 before the browser check of U2.

## 11. Changes against the draft

- No `oAuthProxy`. PR stages use email + password with an allow-list; GitHub OAuth is prod only (S4).
- `BETTER_AUTH_SECRET` and `CONTENT_SIGNING_KEY` are `Alchemy.Random` per stage, not GitHub secrets. Losing state
  rotates them: sessions end and signed URLs expire; API keys survive (plain SHA-256 hashes).
- Better Auth has no static `baseURL`. It uses `allowedHosts` pinned to the deterministic web Worker name, an
  explicit `protocol`, and api has `workersDev: false` (S2, S5).
- State follows the mode: local for `alchemy dev`, `Cloudflare.state()` otherwise. Dev needs no account and no `.env` (S1).
- The API-key rate limit is set explicitly; the default of 10 per day would break agents on day one (S7).
- Auth middleware has one bearer scheme and never names the cookie (S5).
- `GET /api/artifacts/:id` is owner-only; link reads moved to the unauthenticated `share` group; a public
  `meta.config` endpoint was added for the sign-in form.
- R2 keys are `artifacts/<id>/<sha256>` instead of `artifacts/<id>/<version>`; the signed URL carries the hash and
  the kind, so the content Worker needs no D1.
- The content origin sends `CSP: sandbox` and `Referrer-Policy: no-referrer`.
- CI runs the full end-to-end smoke under `alchemy dev`, on forks too.
- Sign-up can be restricted with `SIGNUP_ALLOWED_EMAILS`. This is a new default worth a look from the user: PR
  previews and prod are both closed unless it is set (orchestrator override: open sign-up on a public HTML host invites phishing/abuse).
