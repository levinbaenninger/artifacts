# Runtime spike evidence (2026-12-02)

Throwaway stack in this directory. Versions: alchemy / @alchemy.run/cloudflare 2.0.0-beta.87 (workerd 1.20261026.1,
rolldown 1.2.16), effect 4.2.0, @effect/sql-d1 4.2.0, drizzle-orm / drizzle-kit 1.0.0-rc.6, better-auth /
@better-auth/api-key / @better-auth/drizzle-adapter 1.7.29, typescript 7.0.2, vite = @voidzero-dev/vite-plus-core
8.3.8001, Node 26.14.0, pnpm 12.25.1. Raw logs are in `logs/`.

How it was run (empty HOME, no Cloudflare env, so no profile and no token can be picked up):

```sh
env -i HOME=$PWD/.spike-home USER=spike PATH=<node dir>:/usr/bin:/bin TERM=dumb \
  node node_modules/alchemy/bin/cli.js dev --no-input        # logs/run-dev.sh
```

## S1. `alchemy dev` needs no Cloudflare account — VERIFIED

```
INFO: Dev · dev_spike
INFO: Plan: 7 to create, 9 binding changes
INFO: [Db] created (local) (115ms)        INFO: [Bucket] created (local) (56ms)
INFO: [Content] Started in 81ms → http://localhost:1337/
INFO: Done: 7 succeeded (852ms)
```
`.alchemy/state/artifacts-spike/dev_spike/Db.json`: `"databaseId": "dev:20dd…", "accountId": "00000000000000000000000000000000"`
(the fallback in `@alchemy.run/cloudflare/src/LocalAccount.ts`).

State per mode: `state: Layer.unwrap(Effect.map(Alchemy.AlchemyContext, (c) => c.dev ? Alchemy.localState() : Cloudflare.state()))`.
- `alchemy dev --stage mystage` (name without "dev"), no credentials: boots, sign-up 200 (`logs/dev-mode.log`).
- `CI=true alchemy plan --stage dev_spike` and `--stage pr-1`, no credentials:
  `error: Failed to resolve Cloudflare credentials from the environment: Missing required env: CLOUDFLARE_ACCOUNT_ID`.

Local state keeps `Alchemy.Random` values in plain JSON (`AuthSecret.json` → `{"text":{"__redacted__":"<64 hex>"}}`), so
`.alchemy/` must be gitignored. State and data survive a restart (same user signs in after three restarts).

## S2. Web origin without a dependency cycle — VERIFIED (dev), deployed half read from source

Better Auth `baseURL: { allowedHosts, protocol }` (dynamic config, `better-auth/dist/utils/url.mjs:206`). The front-door
forwards the original `Request` over the service binding, so the api Worker sees the web host.

```
POST http://localhost:8787/api/auth/sign-in/social {"provider":"github"}
  -> redirect_uri=http://localhost:8787/api/auth/callback/github        (web origin, through Website.Vite + binding)
same call straight at the api port 8788 -> redirect_uri=http://localhost:8788/…   (so api must not be public: workersDev:false)
curl -H 'Host: evil.example' …/api/auth/get-session   -> 500 (BetterAuthError: host not in allowed hosts)
POST sign-in with Origin: https://evil.example         -> 403 {"code":"INVALID_ORIGIN"}
matchesHostPattern("artifacts-pr-12-web.levin.workers.dev", "artifacts-pr-12-web.*.workers.dev") => true
matchesHostPattern("evil.workers.dev", "artifacts-prod-web.*.workers.dev") => false
```
`content.url.as<string>()` bound into api `env.CONTENT_URL` resolved to `http://localhost:8789` (no cycle: content
depends on nothing in api). Not run: a deployed service binding to a Worker with `workersDev: false`.

Consequence found on the way: with a dynamic baseURL every direct `auth.api.*` call needs the request headers.
`verifyApiKey({ body: { key } })` failed with `APIError: Dynamic baseURL could not be resolved for this direct auth.api
call. Pass headers…`; `verifyApiKey({ body: { key }, headers })` works.

## S3. `env` from `cloudflare:workers`, D1 migrations — VERIFIED

`GET /api/health` (handler reads the module-scope `env` import):
```
envKeys: ALCHEMY_CLOUDFLARE_ACCOUNT_ID, ALCHEMY_PHASE, ALCHEMY_STACK_NAME, ALCHEMY_STAGE, ALCHEMY_WORKER_NAME,
         AUTH_ALLOWED_HOSTS, BETTER_AUTH_SECRET, BUCKET, CONTENT_SIGNING_KEY, CONTENT_URL, DB
envTypes: BUCKET=R2Bucket, DB=D1Database, everything else string
```
Exactly the `env: {…}` props plus Alchemy's five runtime vars. `HttpRouter.toWebHandler(App)` at module scope with
`MixedScheduler("sync")` and a lazily built Better Auth instance served every request below.

Migrations: `Cloudflare.D1.Database("Db", { migrations: "./migrations" })` on a drizzle-kit 1.0 folder
(`migrations/<ts>_<name>/migration.sql`):
```
sqlite> select id,name from __alchemy_migrations;   -- .alchemy/local/d1/…sqlite
1|20261202161305_init
```
- New migration generated while dev runs: NOT applied (only `[Api] Rebuilding`); the migrations dir is not watched.
- Applied on the next plan: editing `alchemy.run.ts` (`[Db] updated (local)`, row 2) or a plain restart (row 3). Data kept.

## S4. `oAuthProxy` needs a secret shared with prod — VERIFIED by source, not run

`better-auth/dist/plugins/oauth-proxy/index.mjs:69`:
`getEncryptionKey = (ctx, purpose) => derivePurposeKey(opts?.secret ?? ctx.context.secretConfig, purpose)`.
The preview encrypts the state package, prod decrypts it and encrypts the profile payload, the preview decrypts that.
So every preview holds either prod's `BETTER_AUTH_SECRET` or a dedicated `oAuthProxy({ secret })` shared with prod.
Prod's own `/callback/:id/oauth-proxy` endpoint accepts any profile payload encrypted with that key and calls
`handleOAuthUserInfo` + `setSessionCookie`, so whoever holds the shared secret can sign in to prod as any user.
The plugin's own type doc says: "A compromised proxy secret can still affect OAuth flows."
Recommendation: no `oAuthProxy`. Email/password on dev and PR stages, GitHub OAuth on prod only.

## S5. Cookie name and one-scheme auth middleware — VERIFIED

```
protocol "http"  : Set-Cookie: better-auth.session_token=…; Path=/; HttpOnly; SameSite=Lax
protocol "https" : Set-Cookie: __Secure-better-auth.session_token=…; Path=/; HttpOnly; Secure; SameSite=Lax
/api/me with the __Secure- cookie (https mode)      -> 200 {"via":"session"}
/api/me with the un-prefixed name (https mode)      -> 401 no session
```
`better-auth/dist/cookies/index.mjs:23`: with a dynamic baseURL and `protocol` unset the prefix falls back to
`isProduction` (NODE_ENV), so `protocol` must be set explicitly per stage.

Middleware with a single `HttpApiSecurity.bearer` scheme; no `Authorization` header decodes to `Redacted("")`:
```
/api/me cookie only                 -> 200 via=session      /api/me no credentials -> 401 {"_tag":"Unauthorized"}
/api/me Bearer <session token>      -> 200 via=session      /api/me Bearer art_nope -> 401 invalid api key
/api/me Bearer art_…                -> 200 via=apiKey
```

## S6–S10. Other findings the plan relies on

- **S6 publish path.** R2 put, then one `env.DB.batch([upsert artifact, INSERT…SELECT latest_version+1, UPDATE…RETURNING])`,
  then `drizzle-orm/effect-d1` reads (`db.select`, `db.query.artifact.findFirst`). Five concurrent publishes to one
  artifact got versions 6,7,8,9,10 with no duplicate; table shows a contiguous 1..n. Content Worker returned the body
  (`200 text/html`, `<h1>hello v2</h1>`); tampered `sig` → 403; `exp=1` → 403.
- **S7 API-key rate limit.** `@better-auth/api-key` default is 10 requests per 24 h per key (`index.mjs:2377`), stored on
  the key row at creation. The 11th call returned `RATE_LIMITED`. With
  `rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 120 }` and a new key, 30 sequential calls all 200.
- **S8 Website.Vite in dev.** One origin `http://localhost:8787` serves the Vite dev server (`/@vite/client`, `/src/main.ts`
  200), SPA fallback (deep link 200 text/html), and `/api/*` through `front-door.ts` → service binding. `main` resolves
  relative to `rootDir`. `dev: { port, strictPort: true }` pins ports; without it ports follow creation order (1337…).
- **S9 pnpm.** `workerd` needs `allowBuilds: { workerd: true }` in `pnpm-workspace.yaml`; pnpm added
  `minimumReleaseAgeExclude` entries for the effect 4.2.0 packages by itself. Api bundle ≈ 1.5 MB raw, ≈ 410 KB gzip.
- **S10 contract.** `contract/Api.ts` typechecks (tsc 7.0.2, `exactOptionalPropertyTypes`) and `node contract/check.ts`
  shows 200/201/204, 400 for schema failures (empty body), 404/413 tagged errors (`logs/contract-check.txt`).
- API keys are hashed with plain SHA-256 (`index.mjs:2351`), so rotating `BETTER_AUTH_SECRET` does not invalidate them.

## Not verified here

Anything that needs a Cloudflare account: `alchemy deploy`, `Cloudflare.state()` bootstrap, a deployed service binding
to a `workersDev: false` Worker, the Vite production build inside deploy, workerd on linux-x64 in GitHub Actions,
real GitHub OAuth. Also not run: `effect/ui` at runtime, workspace-package imports inside a bundled Worker.
