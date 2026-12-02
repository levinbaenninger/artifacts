# Alchemy v2 (2.0.0-beta.87) on Cloudflare: research notes

Sources, checked 2026-12-02:
- **pkg**: `npm pack` of `alchemy`, `@alchemy.run/cloudflare`, `@alchemy.run/drizzle`, `@alchemy.run/github`, `@alchemy.run/better-auth` and `@alchemy.run/effect-cluster`, all `2.0.0-beta.87`. beta.87 was published 2026-11-12. The tarballs ship `src/` and `lib/*.d.ts`.
- **repo**: `github.com/alchemy-run/alchemy` @ `9c58f00` (2026-12-01). This is newer than beta.87, so the docs and examples may describe features that beta.87 lacks.

Each claim has a tag:
- **[src]**: verified in the beta.87 tarball.
- **[docs]**: from the website/docs or examples at repo HEAD, not cross-checked in the tarball.
- **[inferred]**: my own reasoning.

## 0. Packages and versions

```sh
pnpm add alchemy@2.0.0-beta.87 @alchemy.run/cloudflare@2.0.0-beta.87 effect @effect/platform-node
# optional: @alchemy.run/drizzle @alchemy.run/better-auth @alchemy.run/github (all 2.0.0-beta.87)
pnpm add drizzle-orm@1.0.0-rc.5 better-auth && pnpm add -D drizzle-kit@1.0.0-rc.5 vite @cloudflare/workers-types
```

- The Cloudflare provider is a **separate package**, `@alchemy.run/cloudflare`. Every `@alchemy.run/*` package peer-pins `alchemy` to the exact same beta, so upgrade them together. [src]
- The `effect` peer range is `^4.1.4`, which Effect 4.2.0 (npm `latest`) satisfies. Alchemy uses `effect/http/*` and `effect/Config`; both exist in 4.2. [src]
- `@alchemy.run/drizzle` peer-pins `drizzle-orm` and `drizzle-kit` to **exactly `1.0.0-rc.5`**. That is the Drizzle v1 RC API (`defineRelations`, effect-d1 driver), not 0.4x. `@alchemy.run/better-auth` wants `better-auth ^1.7.5`. [src]
- The v1 `alchemy.secret()`, `ALCHEMY_PASSWORD` and `ALCHEMY_STATE_TOKEN` **do not exist in v2**: grepping both tarballs finds no match. Secrets are `effect/Config` and `Redacted` values (§4). [src]

## 1. Program shape, CLI and stages

The `alchemy.run.ts` file at the repo root default-exports `Alchemy.Stack(name, { providers, state }, Effect)`. [src: `Stack.ts`, and the examples follow it]

```ts
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

export default Alchemy.Stack(
  "artifacts",                                       // stack name
  { providers: Cloudflare.providers(), state: Cloudflare.state() }, // or Alchemy.localState()
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.Bucket("Bucket");
    return { bucketName: bucket.bucketName };      // stack outputs, printed after deploy
  }),
);
```

CLI commands [docs `cli/index.mdx`; `--yes` checked in `src/Cli/commands/confirm.ts`]:

```
alchemy deploy  [--stage s] [--yes] [--no-input] [-c alchemy.run.ts] [--profile p] [--env-file .env]
alchemy plan | destroy | dev | logs [--tail] | drift
alchemy state list|read|delete|bootstrap|teardown
alchemy provider check-env              # CI preflight (exists in src/Cli/commands/provider.ts)
alchemy profile create|edit|...         # local auth; credentials live in ~/.alchemy/profiles.json
```

- `--yes` skips the confirm gate: `confirmOrDecline` returns early when `yes` is set. Pass `--yes --no-input` in CI. [src]
- Stage resolution order: `--stage`, then `$ALCHEMY_STAGE`, then `live_$USER` for deploy, destroy, plan, logs and drift, or `dev_$USER` for `alchemy dev`. Test.make uses `test_$USER`. [docs `environments/stages.mdx`]
- Stage names must match `[a-z0-9][-_a-z0-9]*`, so `pr-42` and `prod` are valid. [docs]
- Every stage gets its own state and its own physical names, such as `myapp-pr_147-photos-9b2c`. [docs]
- In code, `const stack = yield* Stack` (`import { Stack } from "alchemy/Stack"`) gives you `stack.stage` and `stack.name`. [src: `StackSpec { name, stage }`; usage per docs]
- For resources declared at module scope, use `Stack.useSync((stack) => props)`. [docs]
- The CLI runs on **Node `>=22.22.3 <23 || >=24.11.1 <25 || >=25.1.0`** or on Bun. Under Bun it runs `src/*.ts` directly, via the `bun` export condition. [src `bin/cli.js`]

## 2. Cloudflare resources

### 2a. The whole artifact host in one stack

Below is one composite `alchemy.run.ts` plus the API Worker. The pattern comes from `examples/cloudflare-git-service`, which is close to our app: Better Auth + D1 + R2 + a Vite SPA on one origin. **The code in §2a–2c type-checks** with `tsc 5.9 --noEmit` against the beta.87 set, `effect@4.2.0` and `drizzle-orm@1.0.0-rc.5` (`skipLibCheck`; `types: ["@cloudflare/workers-types","node"]`). I have not deployed it. [src: tsc]

```ts
// alchemy.run.ts
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as GitHub from "@alchemy.run/github";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Api from "./src/api/worker.ts";

export default Alchemy.Stack(
  "artifacts",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Drizzle.providers(), GitHub.providers()),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stack = yield* Stack;
    const api = yield* Api;                       // the Effect Worker (2b)
    const web = yield* Cloudflare.Website.Vite("Web", {
      main: "src/web/front-door.ts",             // tiny async Worker: /api/* -> API, rest -> ASSETS
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*"],
      },
      env: { API: api },                          // service binding
      memo: { include: ["src/web/**", "index.html", "vite.config.ts", "package.json"] },
      domain: stack.stage === "prod" ? "artifacts.example.com" : undefined, // PR stages stay on workers.dev
    });

    const gh = yield* GitHub.GitHubEnv;            // undefined outside GitHub Actions [src Env.ts]
    if (gh?.pr) {
      yield* GitHub.Comment("preview-comment", {
        owner: gh.owner, repository: gh.repository, issueNumber: gh.pr,
        body: Output.interpolate`Preview: ${web.url} (commit ${gh.sha.slice(0, 7)})`,
      });
    }
    return { url: web.url, api: api.url.as<string>() };
  }),
);
```

```ts
// src/web/front-door.ts: same shape as examples/cloudflare-git-service/src/worker.ts
export default {
  fetch(req: Request, env: { API: Fetcher; ASSETS: Fetcher }) {
    return new URL(req.url).pathname.startsWith("/api/") ? env.API.fetch(req) : env.ASSETS.fetch(req);
  },
};
```

### 2b. The Effect Worker and its bindings

```ts
// src/api/worker.ts
import { BetterAuth } from "@alchemy.run/better-auth";
import { CloudflareD1 } from "@alchemy.run/better-auth/CloudflareD1";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import { relations } from "./schema.ts";
import ArtifactRoom from "./room.ts";

export const Pages = Cloudflare.R2.Bucket("Pages");          // R2.Bucket props include forceDestroy [src]
export const Cache = Cloudflare.KV.Namespace("Cache");
export const AuthDb = Cloudflare.D1.Database("AuthDb");      // Better Auth migrates this one itself
export const AppDb = Effect.gen(function* () {
  const schema = yield* Drizzle.Schema("app-schema", { schema: "./src/api/schema.ts", out: "./migrations", dialect: "sqlite" });
  return yield* Cloudflare.D1.Database("AppDb", { migrations: schema }); // or migrations: "./migrations"
});

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url, compatibility: { flags: ["nodejs_compat"] }, observability: { enabled: true } },
  Effect.gen(function* () {
    // Construction phase: runs at deploy time (to discover bindings) AND at Worker start.
    const auth = yield* BetterAuth({ basePath: "/api/auth", emailAndPassword: { enabled: true } });
    const pages = yield* Cloudflare.R2.ReadWriteBucket(Pages);
    const kv = yield* Cloudflare.KV.ReadWriteNamespace(Cache);
    const db = yield* Drizzle.D1(yield* Cloudflare.D1.QueryDatabase(yield* AppDb), { relations });
    const rooms = yield* ArtifactRoom;                         // Durable Object namespace
    const signingKey = yield* Config.Redacted("SHARE_SIGNING_KEY"); // auto-bound as secret_text
    return {
      fetch: Effect.gen(function* () {
        const req = yield* HttpServerRequest;
        if (req.url.startsWith("/api/auth")) return yield* auth.fetch;
        const obj = yield* pages.get("hello.html");
        return obj ? HttpServerResponse.text(yield* obj.text()) : HttpServerResponse.text("nf", { status: 404 });
      }).pipe(Effect.orDie),
    };
  }).pipe(Effect.provide(Layer.mergeAll(
    CloudflareD1(AuthDb),
    Cloudflare.R2.ReadWriteBucketBinding,
    Cloudflare.KV.ReadWriteNamespaceBinding,
    Cloudflare.D1.QueryDatabaseBinding,
  ))),
) {}
```

- **Binding model.** Call `Cloudflare.X.ReadWriteY(resource)` during Construction. The call adds the binding at deploy time and returns a typed Effect client at runtime. You still have to provide the matching `*Binding` layer. The `*Http` variants use the REST API instead, for code that runs outside a Worker. [src: `KV/ReadWriteNamespaceBinding.ts`, `R2/ReadWriteBucketBinding.ts`, `D1/QueryDatabaseBinding.ts`; docs `data/kv.mdx`]
- Better Auth defaults:
  - The signing secret defaults to an auto-provisioned `Alchemy.Random`.
  - The schema auto-migrates at deploy over the D1 HTTP API.
  - `migrate: false` opts out of the migration.
  [src `better-auth/BetterAuth.ts`, `CloudflareD1.ts`]
- I keep `AuthDb` apart from `AppDb` so that two migration bookkeepers never share one DB. [inferred]

### 2c. Durable Object

```ts
// src/api/room.ts  [docs compute/durable-objects.mdx; DurableObjectState and SqlMigrations exist in src]
export default class ArtifactRoom extends Cloudflare.DurableObject<ArtifactRoom>()(
  "ArtifactRoom",
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;      // outer: resolve handles
    return Effect.gen(function* () {                         // inner: per-instance API
      let views = (yield* state.storage.get<number>("views")) ?? 0;
      return {
        view: () => Effect.gen(function* () { views += 1; yield* state.storage.put("views", views); return views; }),
      };
    });
  }),
) {}
// In a Worker: const rooms = yield* ArtifactRoom; yield* rooms.getByName(id).view()  -> typed RPC
```

- For SQL-backed DOs, `Cloudflare.SqlMigrations("./drizzle")` in the outer Effect plus `migrations.apply()` in the inner one applies pending SQL whenever an object activates. [docs]
- For async Workers, use `env: { COUNTER: Cloudflare.DurableObject<Counter>("Counter", { className: "Counter" }) }`. [docs `examples/cloudflare-dev`]

### 2d. Domains, routes and zones [src `WorkerProps`, `WorkerDomainConfig`, `WorkerRouteConfig`; docs `networking/custom-domains.mdx`]

```ts
Cloudflare.Worker("Api", { main, domain: "api.example.com" });       // zone must already exist in the account
Cloudflare.Worker("Api", { main, domain: { name, aliases: [...], redirects: [...], previews: true }, workersDev: false });
Cloudflare.Worker("Api", { main, routes: [{ pattern: "example.com/api/*", zoneName: "example.com" }] });
const zone = yield* Cloudflare.Zone.Zone("Zone", { name: "example.com" }).pipe(adopt(true)); // retained on destroy
```

- `adopt` comes from `alchemy/AdoptPolicy`. Pipe `destroy()` from `alchemy/RemovalPolicy` to make a zone deletable. [src]
- `Worker.url` is the canonical URL, and `.urls` lists every URL. [docs]

### 2e. Serving the SPA [src `Website/Vite.ts`, `Workers/Assets.ts`]

- `Cloudflare.Website.Vite(id, props)` is a `Worker` with a `vite` option. During deploy it runs **your own `vite.config.ts`** and merges in Alchemy's Cloudflare integration. You need neither `@cloudflare/vite-plugin` nor a separate build step. [src; docs `examples/cloudflare-website-vite`]
- The `memo.include` globs skip the build when nothing changed. [src]
- With no `main`, it serves static assets only. With `main` (an async module Worker) it gets an `ASSETS` binding plus whatever you put in `env`. [src]
- Asset options:
  - `notFoundHandling: "single-page-application" | "404-page" | "none"`
  - `htmlHandling`
  - `runWorkerFirst: boolean | string[]`
  [src]
- **Two Workers vs one.**
  - The verified pattern is two Workers: `Website.Vite` with an async front-door `main`, plus a service binding to the Effect Worker (git-service, domain-better-auth). One origin means first-party Better Auth cookies and no CORS. [docs/examples]
  - The one-Worker alternative is an Effect `Cloudflare.Worker` with `assets: { directory: "./web/dist", notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*"] }`. Here `assets` takes a string or `{ directory }` [src]. You must run `vite build` before `alchemy deploy`, because no build is wired in [inferred]. `examples/cloudflare-worker` does this with `assets: "./assets"`. [docs]
- There is no Vite *plugin* you install. Other `Website.*` resources exist: Astro, Nextjs, Nuxt, SvelteKit, Waku, Vinext, Vocs, Foldkit, Octane, and StaticSite (any build command plus `outdir`). [src `Website/`]
- **Artifact-host security note.** Agent-published HTML is untrusted. Serve it from a **separate registrable domain** (for example `*.yourartifacts-usercontent.com`), behind its own Worker with `domain`/`routes`. It must never run on the app origin that holds the Better Auth cookie. [inferred, standard practice]

## 3. Env typing and access from Effect

- **Effect Workers.** You rarely touch `env`. Typed clients come from `yield* Cloudflare.R2.ReadWriteBucket(x)` and similar, and DO stubs from `yield* DOClass`. Config comes from `yield* Config.*` during Construction. [src/docs]
- **Raw env.** `Cloudflare.WorkerEnvironment` is a `Context.Service<…, Record<string, any>>` (untyped), re-exported from `alchemy/Workers/WorkerEnvironment`. Use it for an escape hatch: `const env = yield* Cloudflare.WorkerEnvironment`. [src]
- **Async (non-Effect) Workers.** Declare `env` in the props, then infer its type:
  ```ts
  export const Front = Cloudflare.Worker("Front", { main: "./src/front.ts", env: { API: api, PAGES: pagesBucket, KEY: Config.Redacted("KEY") } });
  export type FrontEnv = Cloudflare.InferEnv<typeof Front>;   // D1Database, R2Bucket, KVNamespace, Fetcher, string…
  ```
  `InferEnv` / `GetBindingType` maps resources to the `@cloudflare/workers-types` types. For example, `D1.Database → D1Database`, `R2.Bucket → R2Bucket`, `Redacted → string`, and a DO → `DurableObjectNamespace<Shape>`. A Worker with `assets` also gets `ASSETS`. [src `Workers/InferEnv.d.ts`, `Worker.ts NormalizedBindings`]
- **Gotcha: resolve Config during Construction.** A `Config` you `yield*` only inside `fetch` is **never bound**. Resolve it in the outer Effect and close over it. Bound values are always `secret_text`, and they come from the deployer's env: `.env`, the shell, or Doppler/Infisical/1Password providers. [docs `environments/secrets.mdx`]

## 4. State, secrets and env vars in CI

- **State store.**
  - `Alchemy.localState()` writes `.alchemy/state/<stack>/<stage>/*.json`, for solo use. Add it to `.gitignore`.
  - `Cloudflare.state()` is a Worker with a SQLite DO, plus an auth token and an encryption key kept in the account **Secrets Store**. It is shared by every stack and stage on the account.
  - Options: `{ workerName, accountId, domain }`.
  [docs `state-store/index.mdx`; src `StateStore/`]
- **In CI** (GitHub sets `CI=true`):
  - A *missing* store fails the run instead of bootstrapping one. Run `alchemy state bootstrap` once locally beforehand. [docs; src `State/Provisioning.ts`, `StateStore/State.ts` read `CI`]
  - CI resolves the store credentials from the Secrets Store through an ephemeral edge-preview Worker, so the CI token **needs `Secrets Store Write`**. [docs]
- **CI env vars** [src `cloudflare/Auth/AuthProvider.ts`]:
  - `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`, or `CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL`.
  - `GITHUB_TOKEN` (or `GITHUB_ACCESS_TOKEN`) for `@alchemy.run/github`.
  - `PULL_REQUEST` (number) feeds `GitHub.GitHubEnv.pr`.
  - Optional: `ALCHEMY_STAGE`, `ALCHEMY_PROFILE`.
  - No password or state token.
- **App secrets.** Use `Config.Redacted("X")` during Construction, as in §3, set in the GitHub env of the deploy step. `GitHub.Secret`/`GitHub.Variable` plus `Cloudflare.ApiToken.AccountApiToken` can mint the scoped CI token "as code" (`stacks/github.ts`, deployed once with an admin profile). [docs `environments/ci.mdx`]
- **Token permission groups from the docs:** Workers Scripts Write, Workers KV Storage Write, Workers R2 Storage Write, D1 Write, Queues Write, Pages Write, Account Settings Write, Secrets Store Write, Workers Tail Read. A custom domain needs zone-level permissions on top (Zone/DNS/Workers Routes edit). [docs; zone perms inferred]

## 5. GitHub Actions: per-PR previews

- The **official composite action** `alchemy-run/alchemy@main` hard-codes the stage `staging-<n>` and `prod` on `main`, and has no input to change that. [src `action.yml`]
- For `pr-<n>`, use the **docs' hand-written workflow** below. It is adapted from `environments/ci.mdx` [docs], with three changes [inferred]:
  - `--yes --no-input` added.
  - The secrets hoisted to workflow `env`.
  - The `action.yml` guard that exports `PULL_REQUEST` only when it is non-empty. The docs workflow sets it to `""` on push to main.
  `GITHUB_SHA` and `GITHUB_REPOSITORY*` are set by Actions itself.

```yaml
name: Deploy
on:
  push: { branches: [main] }
  pull_request: { types: [opened, reopened, synchronize, closed] }
concurrency: { group: "deploy-${{ github.ref }}", cancel-in-progress: false }
env:
  STAGE: ${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.number) || (github.ref == 'refs/heads/main' && 'prod' || github.ref_name) }}
  CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
  CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
  GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}           # workflow-level so check-env and destroy see it
  SHARE_SIGNING_KEY: ${{ secrets.SHARE_SIGNING_KEY }} # Construction may re-evaluate Config on destroy
  PR: ${{ github.event.number }}                      # empty on push
jobs:
  deploy:
    if: ${{ github.event.action != 'closed' }}
    runs-on: ubuntu-latest
    permissions: { contents: read, pull-requests: write }
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with: { version: 10, run_install: false }
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm alchemy provider check-env
      # export PULL_REQUEST only when non-empty, as action.yml does (Config.Number("") would be invalid)
      - run: |
          if [ -n "$PR" ]; then export PULL_REQUEST="$PR"; fi
          pnpm alchemy deploy --stage "$STAGE" --yes --no-input
  cleanup:
    if: ${{ github.event_name == 'pull_request' && github.event.action == 'closed' }}
    runs-on: ubuntu-latest
    permissions: { contents: read, pull-requests: write }
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with: { version: 10, run_install: false }
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: '[ "$STAGE" != "prod" ] || { echo "refusing to destroy prod"; exit 1; }'
      - run: |
          export PULL_REQUEST="$PR"
          pnpm alchemy destroy --stage "$STAGE" --yes --no-input
```

- **PR comment.**
  - `GitHub.Comment` keeps a stable logical id, so each push updates the same comment in place. [docs]
  - On destroy, the comment is **kept**: its `delete` handler is a no-op unless `allowDelete: true`. [src `github/Comment.ts`]
  - Credentials are **resolved on demand**. A provider whose resources aren't in the plan is never asked for a token, so local `alchemy dev`/`deploy` work without `GITHUB_TOKEN`: `GitHubEnv` is `undefined` outside Actions, so no Comment gets declared. [src `alchemy/Auth/Demand.ts`]
- **Fork PRs** get no secrets, so previews fail for them. Gate the job with `if: github.event.pull_request.head.repo.full_name == github.repository`. [inferred]
- **Alternative: Worker Previews.** `preview: { of: yield* Cloudflare.Worker.ref("Api", { stage: "prod" }) }` creates a named Preview of the prod Worker rather than a full stage. It has isolated DOs, but its service bindings resolve to *production* deployments. The docs say to use a full stage for multi-Worker PRs. `preview.of` exists in beta.87. [src `Worker.ts:2294`; docs `compute/previews.mdx`]
- Full stages fit our app (Front plus Api plus D1), and give each PR its own D1/R2/KV. [inferred]

## 6. Effect Cluster

- Effect 4.2 ships cluster as **`effect/cluster`**, a stable path, no longer `unstable`. [npm `effect@4.2.0` exports]
- Alchemy integrates it through **`@alchemy.run/effect-cluster`** (beta.87 published, with a `./Cloudflare` entry containing `DurableObjectPool.ts` and `PoolWorker.ts`). [src]
- How it runs on Cloudflare:
  - `ClusterCloudflare.DurableObjectPool("Default")` runs every Entity, Workflow, Singleton and Cron on one pool Worker.
  - Each entity instance is a Durable Object named by type and id. There are no shards, runners or Postgres.
  - Callers do `yield* Room` → `rooms.getByName(id).Join(...)` through the pool's token-gated HTTP gateway.
  - Instances stay alive until `maxIdleTime` by waking the DO alarm every few seconds. That costs alarms.
  [docs `cluster/cloudflare.mdx`, `cluster/calling.mdx`; example `effect-cluster-rooms`]
- **Judgment: don't use it for v1.** [inferred]
  - An artifact host is request/response CRUD: publish a page, store it in R2, put metadata in D1, render it, share it.
  - Plain DOs already give you per-artifact serialization (view counters, live presence) with typed RPC and less machinery.
  - Cluster adds a gateway hop, a token, alarm costs and another beta package.
  - Reconsider only if you need durable multi-step workflows across entities. Even then, `Cloudflare.Workflows` / `effect-workflows` is lighter.

## 7. Gotchas

- **Beta churn.**
  - Breaking changes are expected (README).
  - 15 betas shipped in 3 months: beta.72 on 2026-08-12, beta.87 on 2026-11-12. The repo moves daily.
  - Pin every `alchemy` / `@alchemy.run/*` package to one exact version, and upgrade them together.
  - Docs at HEAD can run ahead of the published package. Check `node_modules/@alchemy.run/cloudflare/src` when something is missing.
  [src/docs]
- **Runtime.** Node 22.22.3+, 24.11.1+ or 25.1+, or Bun. With pnpm or npm on Node, `@effect/platform-node` is the needed optional peer; Bun uses `@effect/platform-bun`. [src `bin/cli.js`; inferred for the peer choice]
- **No wrangler.**
  - wrangler is only a devDependency of `alchemy`. Deploys go through `@distilled.cloud/cloudflare` (REST).
  - `alchemy dev` runs **workerd directly**, pinned as a dependency of `@alchemy.run/cloudflare-runtime` (`workerd 1.20261026.1`). It has its own local simulators for KV, R2, D1, DO, Queues and more, not Miniflare.
  - Local resource ids are prefixed `dev:`.
  - `Website.*` runs the framework's own dev server with HMR.
  - `/cdn-cgi/handler/scheduled` triggers crons.
  [src package.json; docs `cloudflare/local-development.mdx`]
- **D1 migrations.**
  - D1 keeps its own `__alchemy_migrations` table. On first deploy it adopts an existing drizzle-kit or wrangler history one way.
  - History is forward-only and linear. An edited applied file fails with `RewrittenMigrationHistoryError`.
  - **`Drizzle.Schema` runs `drizzle-kit generate` during `alchemy deploy`.** In CI, that can generate and apply SQL that never lands in git.
  - Fix: commit migrations, and add a CI step that runs `drizzle-kit generate` and fails on `git diff --exit-code migrations/`. Or set `migrations: "./migrations"` (a plain directory) so CI only applies committed files.
  [src `D1/Database.ts`, `drizzle/Schema.ts`; fix inferred]
- **The CI state store must exist first** (§4). Also never run `alchemy dev --stage prod`: it is a live ⇄ local swap of that stage. [docs]
- **Zones and some resources are retained on destroy by default.** PR stages delete D1, R2 and KV on destroy. An R2 bucket that still has objects needs `forceDestroy: true` in PR stages; consider `forceDestroy: stack.stage !== "prod"`. [src `R2/Bucket.d.ts`; inferred for the stage gating]
- **Construction runs twice**: once at deploy, for binding discovery, and once at Worker start. Keep it deterministic and free of side effects, and do runtime work only in the returned handlers. [docs `secrets.mdx`]
- **The composite action only knows `staging-<n>`** (§5).
