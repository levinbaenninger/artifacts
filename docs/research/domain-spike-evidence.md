# Domain spike evidence (2026-12-02)

Throwaway. `@alchemy.run/domain`, `alchemy`, `@alchemy.run/cloudflare`, `@alchemy.run/effect-cluster` 2.0.0-beta.87,
effect 4.2.0, better-auth 1.7.29, drizzle-orm 1.0.0-rc.6, Node 26.14.0 (Vite+), workerd 1.20261026.1.
`./run-dev.sh <log> [stack file]` runs `alchemy dev --no-input` with an empty HOME and no Cloudflare env.
Ports: Api 9788, Content 9789 (both `strictPort`). The Effect Cluster pool Worker took 1337: its props cannot be set.

Layout: `model/` is the domain package (imports only `@alchemy.run/domain` and `effect`), `server/` the adapters and
Workers, `server/contract/` a copy of `packages/domain/src/{Api,ContentUrl}.ts`, `server/auth/` a copy of the api's
Better Auth files with `env` as an argument, `migrations/` the app's init migration plus one of the spike's.

| id | what ran | result | log |
|---|---|---|---|
| D1 | `vitest run`: 9 tests, stories over the in-memory host, `Domain.verify(Artifacts)` | 9 passed, verify `[]` | `logs/stories.txt` |
| D2 | `alchemy dev`, `alchemy.run.ts` (Cloudflare-native DOs) | `Plan: 8 to create, 22 binding changes`, `Done: 8 succeeded (3.9s)` | `logs/dev-cf.log` |
| D3 | repo `scripts/smoke.ts`, unchanged, against `http://localhost:9788` | `22 passed, 0 failed`, twice | `logs/smoke-cf.txt` |
| D4 | `probe/bench.ts` (session cookie, n=10 and n=20) | writes p50 35-40 ms, get 4.5 ms, list 6.7 ms; list read-your-writes misses 0 of 40 | `logs/bench-cf.txt` |
| D5 | `probe/domain-client.ts`: the domain Api itself at `/api/domain` | no cookie -> `Unauthorized`; `watch` over WebSocket pushed `[1,2,3]` | `logs/domain-client-cf.txt` |
| D6 | `probe/mcp.ts`: `toMcp(OwnerApi)` at `/mcp`, protocol 2026-07-28 | 6 tools; no key -> typed `Unauthorized`; API key lists, renames, reads | `logs/mcp-cf.txt` |
| C1 | `alchemy dev alchemy.cluster.run.ts` (Effect Cluster), as installed | `Stripping types is currently unsupported for files under node_modules … alchemy/src/Runtime/Bootstrap.ts` | `logs/dev-cluster-1-node-import-error.log` |
| C2 | same, after editing `node_modules/alchemy/package.json` (`./Runtime/Bootstrap` -> `lib/`) | boots: `RunnersPool` Worker, `ClusterEntity`/`ClusterScheduled`/`ClusterWorkflow`, `Cron(* * * * *)` | `logs/dev-cluster-2-env-stores.log` |
| C3 | `scripts/smoke.ts` against the cluster host | `10 passed, 12 failed`: `[RunnersPool] projection Library failed; retrying … reading 'batch'` | `logs/smoke-cluster-1.txt` |
| C4 | env keys per isolate | pool: only `CLUSTER_*`, `Cluster*`, `ALCHEMY_*`; Api: `DB`, `BUCKET`, … | `logs/dev-cluster-2-env-stores.log` (`RuntimeEnv keys`) |
| C5 | stores through `Cloudflare.D1.QueryDatabase` / `R2.ReadWriteBucket` binding services | plan binds `[Api/Db]`, `[Api/Bucket]`; in the pool `BoundRuntimeEnv: undefined undefined` | `logs/dev-cluster-3-bound-stores.log` |
| C6 | `probe/domain-client.ts` against the cluster host | commands 11-23 ms, view get 12-18 ms; a get right after the command -> `ArtifactNotFound` (view behind); `watch` timed out, `Not an upgradeable ServerRequest` | `logs/domain-client-cluster.txt` |

Also seen: a projection whose handler fails is retried without end (C3). Read from source, not run:
`@alchemy.run/domain/EffectCluster` imports `@effect/sql-pg`; the pool Worker's props are fixed in
`effect-cluster/src/Cloudflare/DurableObjectPool.ts` (`main`, `nodejs_compat`, three `CLUSTER_*` vars).
