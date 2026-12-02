# artifacts

Provider-neutral artifact host. Agents publish HTML or Markdown over HTTP with an API key; owners view, version and
share. The spec is [docs/plan.md](docs/plan.md); research behind it is in [docs/research/](docs/research/), decisions
in [docs/adr/](docs/adr/).

## Commands

Node and pnpm come from Vite+ (`vp`). Do not install them another way.

| command                              | what it does                                                             |
| ------------------------------------ | ------------------------------------------------------------------------ |
| `vp install`                         | install the workspace                                                    |
| `vp run check`                       | format, lint, type check and Effect diagnostics (`effect-tsgo vp check`) |
| `vp exec effect-tsgo vp check --fix` | the same, applying fixes                                                 |
| `vp test`                            | Vitest across the workspace                                              |
| `vp run -r build`                    | build every package that has a `build` script                            |
| `pnpm dev`                           | `alchemy dev`: the whole stack on localhost:8787-8789, no account needed |
| `pnpm smoke [url]`                   | `scripts/smoke.ts` end to end against a running stage (default :8787)    |

Always run `vp run check`, never bare `vp check`. The lint config loads the Effect preset, which only the
`effect-tsgo` wrapper can resolve; bare `vp check` fails with `Unknown plugin: 'effecttsgo'`. The pre-commit hook
runs `vp staged`, which goes through the wrapper too.

## Layout

- `packages/domain`: the domain model on `@alchemy.run/domain` and the frozen public contract. The model lives in
  kind-suffixed files (`Artifact/Artifact.aggregate.ts`, `Library/Library.projection.ts`, `OwnerApi.api.ts`, …),
  has no barrel, and is imported by path (`@artifacts/domain/Artifacts.model`). `"."` exports the HttpApi contract
  (`Api.ts`) and signed content URLs (`ContentUrl.ts`). It imports only `@alchemy.run/domain`, `alchemy` (types) and
  `effect`. Changing `Api.ts` needs a PR of its own. The design is [docs/plan-domain.md](docs/plan-domain.md).
- `apps/api` hosts the model on Cloudflare Durable Objects (`Hosting.ts`, [ADR 0002](docs/adr/0002-domain-hosting.md))
  in a class Worker (`ApiWorker.ts`, resources in `Resources.ts`). Its public HttpApi handlers call the model
  through `clientInProcess`. The Worker's init also runs in Node while the stack is planned, so read bindings
  through `RuntimeEnv`, never from `cloudflare:workers`.
- `packages/cli`: the `artifacts` CLI, built with `vp pack`.
- `apps/content`: the content Worker. `apps/web`: the SPA.
- Internal packages export source (`"exports": { ".": "./src/index.ts" }`) and are consumed as `workspace:*`.
- Versions are pinned in the `pnpm-workspace.yaml` catalog. Bump `vite-plus` and `@effect/tsgo` together; the
  support matrix is exact.
- Tests import from `vite-plus/test`, not `vitest`. Model behaviour is specified by stories
  (`packages/domain/test/Artifacts.story.test.ts`); `apps/api/test/PublicApi.test.ts` runs the public handlers
  over the model in memory.
- `apps/api/migrations` is drizzle-kit output. Change `src/db/schema.ts`, then run
  `pnpm --filter @artifacts/api exec drizzle-kit generate`; CI fails on drift.
