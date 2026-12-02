# Frontend UI kit and repo tooling: research

Date: 2026-12-02. Scope: UI kit, client state, routing, Vite+ monorepo tooling, @effect/tsgo.

Tags: **[src]** = verified from source (packed npm tarball, GitHub repo, or a command I ran in /tmp). **[docs]** = quoted from official docs (site or the docs shipped inside the package). **[inf]** = my inference.

## TL;DR

1. **Effect UI and effectcn don't use React.** Both use an Elm Architecture framework (`Html.component`, `BrowserHost.mount`). Neither fits a React SPA. [src]
2. **effect@4.2.0 already ships Effect UI in the core package**, as `effect/ui`, `effect/ui/html` and `effect/ui/kit`, all marked `@stability unstable`. The site and README still say "not on npm, use pkg.pr.new". [src]
3. **Recommendation for this React SPA:** shadcn (`--base base` for Base UI) + Tailwind v4 for components, `@effect/atom-react@4.2.0` + `AtomHttpApi` (from `effect/reactivity`) for typed server state, and TanStack Router. [inf, based on facts tagged src]
4. **Vite+ 1.8.0:** `vp create vite:monorepo` scaffolds `apps/*`, `packages/*` and `tools/*` with a pnpm catalog. `vp check` runs oxfmt, oxlint and a **tsrs** type check. It does not run tsgo. [src]
5. **@effect/tsgo 0.74.1 supports exactly the oxlint 1.94.0 and tsrs 7.1.0-beta.tsrs4 that vite-plus 1.8.0 pins.** `effect-tsgo vp check` adds Effect diagnostics to `vp check`. I ran it and it works. A bare `vp check` with the Effect preset **fails** ("Unknown plugin: 'effecttsgo'"), so every entry point has to go through the wrapper. [src]

---

## 1. Effect UI (ui.effect.website, github.com/Effect-TS/ui)

- **What it is:** README: "A frontend library for Effect. Each component is an Elm Architecture program of its own … A component owns its Model (defined with `Schema` …), handles its messages with a pure `update`, and renders its Model with `view`." Side effects run as Commands and Subscriptions, data comes from `Query`, and services are provided as `Layer`s. [src: README]
- **Not a shadcn registry, not atom-based, not React.** `@effect/ui` peer-depends only on `effect ^4.1.4`. React appears only in devDependencies, for the js-framework-benchmark comparison results under `packages/ui/benchmark`. There is no React adapter. Interop runs through custom elements, both ways (LLMS.md "Custom elements" section). [src]
- **Repo:** created 2026-11-15, MIT, about 500 stars. Packages: `ui`, `ui-kit`, `ui-devtools`, `ui-opentui`, `ui-native`. [src]
- **Install (README, verbatim):** [src]
  ```bash
  pnpm add effect \
    @effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@<sha> \
    @effect/ui-kit@https://pkg.pr.new/Effect-TS/ui/@effect/ui-kit@<sha>
  ```
  Starter: `pnpm create vite my-app --template vanilla-ts --no-interactive`. tsconfig needs `strict` and `exactOptionalPropertyTypes`. [src]
- **Discrepancy:** the packed `effect@4.2.0` tarball contains `dist/ui/*` (Component, Query, Router, Route, UiAtom, View …) and `dist/ui/kit/*`, exported as `effect/ui`, `effect/ui/html` and `effect/ui/kit`. Its own ai-docs import from `"effect/ui"`. The ui repo's LLMS.md still imports from `@effect/ui`. So 4.2 ships it in core, while the website and README describe the snapshot install. [src]
- **Components (`effect/ui/kit` in 4.2.0, headless, unstyled):** Accordion, AlertDialog, Autocomplete, Avatar, Button, Calendar, Checkbox, CheckboxGroup, Collapsible, Combobox, ContextMenu, DateField, DatePicker, Dialog, DirectionProvider, Dismissal, Drawer, Field, Fieldset, FileDrop, Form, Input, ListNavigation, Menu, Menubar, Meter, NavigationLinks, NavigationMenu, NumberField, OTPField, Popover, Positioning, PreviewCard, Progress, RadioGroup, RangeCalendar, ScrollArea, Select, Separator, Slider, SortableList, Swipe, Switch, Tabs, TimeField, Toast, Toaster, Toggle, ToggleGroup, Toolbar, Tooltip, Typeahead, VirtualGrid, VirtualKeyboard, VirtualList. **No Table or Card** (VirtualGrid/VirtualList are the nearest to a table). [src: dist listing]
- **Styling:** headless. Tailwind is not part of Effect UI itself. [src]

## 2. effectcn (www.effectcn.com)

- **What it is:** a **shadcn-format registry** of Tailwind-styled wrappers around Effect UI's kit. `https://www.effectcn.com/r/registry.json` has `"$schema": "https://ui.shadcn.com/schema/registry.json"` and 48 items (47 components + `base`). `r/button.json` is a `registry:ui` item whose `ui/button.ts` does `import { Button as KitButton … } from "@effect/ui-kit"`. [src]
- **Not React.** Its install page says the components are defined with `Html.component`, mounted with `BrowserHost.mount`, and it never mentions React. [docs]
- **Install (docs/installation, verbatim):** [docs]
  ```bash
  pnpm create vite my-app --template vanilla-ts --no-interactive
  pnpm add effect@4.1.6 \
    @effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c827 \
    @effect/ui-kit@https://pkg.pr.new/Effect-TS/ui/@effect/ui-kit@9a74c827
  pnpm add -D tailwindcss @tailwindcss/vite
  pnpm dlx shadcn@4.23.1 add @effectcn/button
  ```
  `components.json` registry entry: `"@effectcn": "https://www.effectcn.com/r/{name}.json"`. Use the `@effectcn/` prefix, because "a bare name installs from another registry". Setup also needs `#ui/*` and `#lib/*` package.json `imports`, plus `exactOptionalPropertyTypes`. [docs]
- **Tailwind:** uses `@import "tailwindcss";` and `@tailwindcss/vite`, so Tailwind v4 (latest is 4.3.5). [docs + inf]
- **Items:** accordion, alert-dialog, autocomplete, avatar, base, button, calendar, checkbox, checkbox-group, collapsible, combobox, context-menu, date-field, date-picker, dialog, direction-provider, drawer, field, fieldset, file-drop, form, input, menu, menubar, meter, navigation-links, navigation-menu, number-field, otp-field, popover, positioning, preview-card, progress, radio-group, range-calendar, scroll-area, select, separator, slider, switch, tabs, toast, toggle, toggle-group, toolbar, tooltip, virtual-keyboard, virtual-list. **No table or card.** [src]
- **Version skew:** it pins `effect@4.1.6` and the snapshot `@effect/ui-kit`, while effect 4.2.0 ships the kit as `effect/ui/kit`. Mixing them with effect 4.2 would likely mean two kit copies or import-path edits. [inf]
- The site footer says "Not affiliated with Effectful Technologies". `github.com/Effect-TS/effectcn` exists but is empty (created 2026-12-02). [src]

### Recommendation

The brief fixes a **React SPA**, so neither kit drops in.

- **Primary:** shadcn@4.23.1 + Tailwind v4 + React 19, with `@effect/atom-react@4.2.0` for state and data. `shadcn init --help` shows `-t vite` and `-b, --base <base> (base, radix, aria)`, so Base UI is selectable (`--base base`). Default preset: `base-nova`. [src: ran `npx shadcn@4.23.1 init --help`] shadcn's catalog includes Card, Table, Sonner/toast and so on, which our artifact list and detail pages need. [inf]
  ```bash
  cd apps/web && pnpm dlx shadcn@4.23.1 init -t vite -b base
  pnpm dlx shadcn@4.23.1 add button card dialog table sonner dropdown-menu input
  ```
  (the component names come from shadcn's catalog [inf]; check them with `shadcn add --help` / `view`)
- **Alternative, only if we drop React:** `effect/ui` + `effect/ui/kit` from effect 4.2 (no extra deps, routing/SSR/Query built in), plus effectcn styling once it targets `effect/ui/kit`. It's unstable, in public preview, and has no Table or Card. Not recommended for v1. [inf]

## 3. @effect/atom-react 4.2.0 + AtomHttpApi

- `@effect/atom-react@4.2.0` (npm `latest`). Peers: `react >=19 <20`, `effect ^4.2.0`, **`scheduler >=0.25 <0.29` (required, install it)**. Exports: `RegistryProvider`, `RegistryContext`, `useAtomValue`, `useAtomSet`, `useAtom`, `useAtomSuspense`, `useAtomMount`, `useAtomRefresh`, `useAtomSubscribe`, `useAtomInitialValues`, `useAtomRef*`, plus hydration and ScopedAtom helpers. [src: dist/*.d.ts]
- The atom core lives in **effect itself**: `effect/reactivity` → `Atom`, `AtomHttpApi`, `AtomRpc`, `AsyncResult`, `AtomRegistry`, `Reactivity`, `Hydration`. HttpApi is at `effect/http-api`, and the HTTP client at `effect/http` (`FetchHttpClient.layer`). There is no `unstable/` prefix in 4.2. [src]
- `AtomHttpApi.Service<Self>()(id, { api, httpClient, baseUrl?, transformClient?, transformResponse?, runtime? })` returns a service class with `.query(group, endpoint, request & { reactivityKeys?, staleTime?, timeToLive?, serializationKey? })` → `Atom<AsyncResult<A, E>>`, and `.mutation(group, endpoint)` → `AtomResultFn` whose input accepts `reactivityKeys`, which are invalidated on success. [src: AtomHttpApi.d.ts]

**Minimal example.** It type-checks against effect 4.2.0, atom-react 4.2.0 and React 19.3.1, under both `tsc` 5.9 and `effect-tsgo tsc` (TS 7), with `strict` and `exactOptionalPropertyTypes`. [src: /tmp/atom-check]

```ts
// packages/domain/src/Api.ts  (shared by worker + web)
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

export const ArtifactId = Schema.String.pipe(Schema.brand("ArtifactId"))
export class Artifact extends Schema.Class<Artifact>("Artifact")({ id: ArtifactId, title: Schema.String }) {}
// 4.2: Schema.TaggedError (Schema.TaggedErrorClass does NOT exist)
export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()("ArtifactNotFound", {}, { httpApiStatus: 404 }) {}

export class ArtifactsGroup extends HttpApiGroup.make("artifacts")
  .add(HttpApiEndpoint.get("list", "/artifacts", { success: Schema.Array(Artifact) }))
  .add(HttpApiEndpoint.get("get", "/artifacts/:id", { params: { id: ArtifactId }, success: Artifact, error: ArtifactNotFound }))
  .add(HttpApiEndpoint.post("create", "/artifacts", { payload: Schema.Struct({ title: Schema.String }), success: Artifact })) {}

export class Api extends HttpApi.make("artifacts-api").add(ArtifactsGroup) {}
```

```ts
// apps/web/src/api.ts
import { FetchHttpClient } from "effect/http"
import { AtomHttpApi } from "effect/reactivity"
import { Api } from "@artifacts/domain"

export class ApiClient extends AtomHttpApi.Service<ApiClient>()("ApiClient", {
  api: Api, httpClient: FetchHttpClient.layer, baseUrl: "/api",
}) {}
export const artifactsAtom = ApiClient.query("artifacts", "list", { reactivityKeys: ["artifacts"] })
export const createArtifact = ApiClient.mutation("artifacts", "create")
```

```tsx
// apps/web/src/App.tsx
import { RegistryProvider, useAtomSet, useAtomValue } from "@effect/atom-react"
import { AsyncResult } from "effect/reactivity"
import { artifactsAtom, createArtifact } from "./api.ts"

function ArtifactList() {
  const result = useAtomValue(artifactsAtom)
  const create = useAtomSet(createArtifact, { mode: "promise" })
  return (
    <div>
      {AsyncResult.match(result, {
        onInitial: () => <p>Loading…</p>,
        onFailure: (f) => <p>Error: {String(f.cause)}</p>,
        onSuccess: ({ value }) => <ul>{value.map((a) => <li key={a.id}>{a.title}</li>)}</ul>,
      })}
      <button onClick={() => create({ payload: { title: "New" }, reactivityKeys: ["artifacts"] })}>Add</button>
    </div>
  )
}
export const App = () => <RegistryProvider><ArtifactList /></RegistryProvider>
```

Install: `pnpm add effect@4.2.0 @effect/atom-react@4.2.0 react react-dom scheduler`. [src]
Better Auth cookies on same-origin `/api` work with the default fetch. For credentials or headers, use `transformClient`. [inf]

## 4. Routing

TanStack Router is the usual pick for a typed Vite React SPA: `@tanstack/react-router@1.170.46`, with `@tanstack/router-plugin@1.170.0` (Vite plugin, file-based routes, peer `vite >=6.0.0`). [src: npm view] It fits this stack because loaders can call `registry.set`/atoms, and search params validate with Standard Schema (Effect `Schema.toStandardSchemaV1`). [inf] `vp create` lists `@tanstack/start` as a shorthand template [docs], but we don't need SSR: the worker serves the SPA plus `/api`. React Router 8.5.3 is the other option. [src: npm]

## 5. Vite+ (vite-plus 1.8.0, `vp`)

Installed globally: `vp v1.6.0`. **1.8.0 was published 2026-11-24.** Its pinned toolchain: vite 8.3.8 (`@voidzero-dev/vite-plus-core@8.3.8001`), rolldown 1.2.19, vitest 5.1.1, oxfmt 0.79.0, oxlint 1.94.0, tsrs 7.1.0-beta.tsrs4. [src: `vp --version` in a project with local 1.8.0] Docs ship in the package at `node_modules/vite-plus/docs` and online at https://viteplus.dev/guide/. [src]

**Scaffold** [src: ran it]
```bash
vp create vite:monorepo --directory artifacts --package-manager pnpm   # --directory must be relative
# inside it:
vp create vite:application   # apps/*
vp create vite:library       # packages/*
```
Built-in templates: `vite:monorepo`, `vite:application`, `vite:library`, `vite:generator`. Flags include `--hooks` / `--no-hooks`, `--agent`, `--no-interactive` and `--approve-builds`. [docs: guide/create.md]

The 1.8.0 scaffold produced (Node 26.14.0, pnpm 12.25.1): [src]
```yaml
# pnpm-workspace.yaml
packages: [apps/*, packages/*, tools/*]
catalogMode: prefer
catalog:
  "@types/node": ^26.6.5
  typescript: ^7.0.2
  vite: npm:@voidzero-dev/vite-plus-core@8.3.8001
  vite-plus: 1.8.0
overrides:
  vite@*: "catalog:"
```
```ts
// vite.config.ts (root)
import { defineConfig } from "vite-plus";
export default defineConfig({
  fmt: {},
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  run: { cache: true },
});
```
Root package.json: `"devDependencies": { "vite-plus": "catalog:" }`, `"devEngines.packageManager": { "name": "pnpm", "version": "12.25.1", "onFail": "download" }`, `"scripts": { "ready": "vp check && vp run -r test && vp run -r build", "dev": "vp run website#dev" }`. Library packages use `vp pack` (tsdown, `dts.generator: "tsgo"`) → `dist`. [src]

**Config blocks (all in the root `vite.config.ts`)** [docs]
- `lint`: Oxlint config plus `options: { typeAware, typeCheck }` and `overrides: [{ files, plugins, rules }]`. "Oxlint disables nested configs in Vite+ mode", so use root overrides instead (globs like `apps/web/**`).
- `fmt`: Oxfmt options (`singleQuote`, `semi`, `sortPackageJson`, `ignorePatterns`) and `overrides: [{ files, options }]`.
- `test`: Vitest config (`include`, `coverage` …), run with `vp test`.
- `staged`: `{ '*': 'vp check --fix' }` runs through `vp staged`. It bundles lint-staged 17 and needs Node ≥22.22.1/24.11 and Git ≥2.32. The hook script is `.vite-hooks/pre-commit` containing `vp staged`. Install it with `vp config` / `vp hooks enable`. Disable per process with `VP_GIT_HOOKS=0`.
- `check`: `{ fmt?: boolean, lint?: boolean }` defaults for `vp check`.
- `run`: `cache` (default `{ scripts: false, tasks: true }`, root only), `enablePrePostScripts`, and `tasks: Record<string, string | string[] | { command, dependsOn, cache: { env, untrackedEnv, input, output }, cwd }>`. `dependsOn` takes `pkg#task` or `{ task, from: "dependencies" }`. Only `vp run` uses the task cache. "A direct command such as `vp build` does not use the task cache."
- `create.templates`: local generators.

**`vp check`** [docs: guide/check.md]: "runs format, lint, and type checks together … TypeScript type checks through [tsrs]". "When both `typeAware` and `typeCheck` are enabled … `vp check` also runs TypeScript type checks through the Oxlint type-aware path powered by `tsrs-lint`." Formatting fails fast unless you pass `--continue-on-error`. A type-check-only run is `vp check --no-fmt --no-lint`.

**`vp run`**: `vp run <task>`, `vp run -r <task>` (recursive) and `vp run pkg#task`. Caching verified: a second `vp run check` printed `vp run: cache hit, 499ms saved.` [src]

**GitHub Actions** [docs: guide/ci.md; version: src]
```yaml
- uses: actions/checkout@v5
- uses: voidzero-dev/setup-vp@v1.22.0      # latest release 2026-10-23; docs: "Do not use the v1 tag"
  with:
    node-version: '24'
    cache: true                            # setup-vp runs `vp install` by default
- run: vp run check                        # wrapper task, see §6 (NOT bare `vp check`)
- run: vp test
- run: vp run -r build
```
setup-vp auto-detects the vite-plus version from the package.json catalog entry. Inputs include `cache-toolchain`, `run-install` and `node-version-file`. [src: action.yml] To reuse Vite Task results across runs, restore `node_modules/.vite/task-cache` after setup-vp, as described in the guide's "github-actions-cache" page. [docs]

## 6. @effect/tsgo 0.74.1 with Vite+

- **What it is:** "A wrapper for both TSRS and TypeScript-Go that builds the Effect Language Service". Binary: `effect-tsgo`. The support matrix for 0.74.1 covers TypeScript 7.0.2 / 7.1.0-beta, **tsrs 7.1.0-beta.tsrs4** (among others) and **Oxlint 1.94.0** (among others), which exactly matches vite-plus 1.8.0's pins. [src: README]
- **`vp check` does not run tsgo.** It runs stock tsrs and oxlint. Two ways to inject Effect rules: [src/docs]
  - **A (verified, recommended): wrapper.** `effect-tsgo vp check`. "`vp` runs the CLI of the installed `vite-plus` package, so that the Oxlint it starts (for `vp check`, `vp lint`, and scripts run through `vp run`) uses the Effect-patched binding … from Vite+ 1.7.0, which lints with its own `tsrs`, the Effect-patched build of that `tsrs` version." No changes to node_modules. [docs, then src: ran it]
  - **B (from docs, untested): patch.** `"prepare": "effect-tsgo patch --oxlint"` rewrites node_modules. Don't use it with pnpm's global virtual store. [docs]
- **Verified run** (vite-plus 1.8.0, @effect/tsgo 0.74.1, effect 4.2.0, in the scaffolded monorepo and in a standalone project): [src]
  - Bare `vp check` with the preset → `Failed to parse … Unknown plugin: 'effecttsgo'`. **Every entry point has to go through the wrapper**: CI, staged, the `ready` script and editor tasks. The editor's oxlint extension will likely error on this config too. [src; editor: inf]
  - `effect-tsgo vp check` reported `typescript(TS2322)` (tsrs type check) and `effecttsgo(floating-effect)`, alongside the scaffold's `vite-plus/oxlint-plugin` jsPlugin.
  - With the tsconfig plugin at its default settings, the floating Effect was reported twice (`TS377001` from the patched tsrs, plus the oxlint rule). Setting `"diagnostics": false` on the plugin, as the tsgo docs recommend, removes the duplicate.
  - `vp run typecheck` running `effect-tsgo tsc -p tsconfig.json --noEmit` works: `vp run` resolves `.bin` tools.

**Wiring (verified config):**
```ts
// vite.config.ts (root)
import { recommended } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "vite-plus";
export default defineConfig({
  fmt: {},
  lint: {
    extends: [recommended],                       // or strict / correctness / effectNative …
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
    overrides: [{ files: ["apps/web/**"], plugins: ["react"] }],
  },
  staged: { "*": "effect-tsgo vp check --fix" },
  run: {
    cache: true,
    tasks: {
      check: "effect-tsgo vp check",
      typecheck: "effect-tsgo tsc -b",            // optional full tsc 7 pass (project refs)
    },
  },
});
```
```jsonc
// tsconfig.base.json (editor LSP gets quickinfo/refactors; lint owns diagnostics)
{ "compilerOptions": { "strict": true, "exactOptionalPropertyTypes": true,
  "plugins": [{ "name": "@effect/language-service", "diagnostics": false }] } }
```
- Pin `vite-plus` and `@effect/tsgo` together in the catalog. The support matrix is exact, so bumping vite-plus alone can break the wrapper. Add a Renovate group for them. [inf]
- Use `effect-tsgo` as the only TS language server in the editor. The README says "Use `effect-tsgo` instead of `tsgo`, not alongside it." [docs]
- `exactOptionalPropertyTypes` is required by Effect UI, and the AtomHttpApi example compiles cleanly with it, so turn it on repo-wide. [src]

## 7. Recommended monorepo layout

Follows the `vp create vite:monorepo` conventions (`apps/*`, `packages/*`, `tools/*`, pnpm catalog). [src] Package boundaries: [inf]

```
artifacts/
├─ vite.config.ts            # root lint/fmt/staged/run.tasks (§6)
├─ pnpm-workspace.yaml       # catalog: effect 4.2.0, @effect/atom-react 4.2.0, @effect/tsgo 0.74.1,
│                            #   vite-plus 1.8.0, react 19, drizzle, better-auth, alchemy …
├─ tsconfig.base.json
├─ .vite-hooks/pre-commit    # `vp staged`
├─ .github/workflows/ci.yml  # setup-vp@v1.22.0 → vp run check / vp test / vp run -r build
├─ alchemy.run.ts            # infra (or apps/infra/) – Alchemy v2 stack
├─ apps/
│  ├─ web/                   # React 19 SPA: vite.config.ts (react + tailwind + tanstack router plugins),
│  │                         #   shadcn components.json, src/routes, src/api.ts (AtomHttpApi)
│  └─ worker/                # ONE Cloudflare Worker: HttpApi impl (effect/http-api HttpApiBuilder),
│                            #   Better Auth, R2/D1 bindings, serves apps/web build as static assets
├─ packages/
│  ├─ domain/                # Schema models + HttpApi/HttpApiGroup definitions + errors (no runtime deps)
│  ├─ db/                    # Drizzle schema, migrations, Effect repo services
│  └─ cli/                   # agent-facing publish CLI (effect/cli + HttpApiClient over packages/domain)
└─ tools/                    # vp create vite:generator templates (optional)
```

- Use one worker, not apps/api + apps/web workers. Same-origin `/api` keeps Better Auth cookies simple, and Workers static assets can serve the SPA. [inf]
- For internal packages (`domain`, `db`), set `"exports": { ".": "./src/index.ts" }` and skip `vp pack`. Use `workspace:*` deps. Only `packages/cli` needs `vp pack` (it gets published). [inf]
- Replace the scaffold's app `"build": "tsc && vp build"` with `"build": "vp build"`, and leave type checking to `vp run check`. [inf]
- Keep `packages/domain` free of React and the Cloudflare runtime, so web, worker and cli all import it. Its HttpApi definition is what makes `AtomHttpApi` (web) and `HttpApiClient` (cli) typed. [inf]

## Open risks

- `effect/ui`, `effect/reactivity` and `AtomHttpApi` are all `@stability unstable` in 4.2. [src]
- The wrapper requirement means anyone who runs bare `vp check` sees a config error. Document it in AGENTS.md and the README, or keep the Effect preset in a separate `effect-tsgo oxlint -c` config so bare `vp check` still works without Effect rules. [inf]
- setup-vp on CI must run Node ≥22.22.1 for `vp staged` (hooks only). The `node-version: '24'` shown above is fine. [docs]
