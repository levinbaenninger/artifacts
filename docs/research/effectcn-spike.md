# effectcn on effect 4.2 `effect/ui/kit`: spike result

Date: 2026-12-02. Spike: `spikes/effectcn/` (throwaway). Goal: find out whether effectcn components run on effect 4.2's built-in `effect/ui/kit` once their imports are rewritten, and how to wire that with Vite+ 1.8.0 and Tailwind v4.

**Answer: yes.** Rewriting the import paths was the only change. No component file needed a hand edit.

## Verdict per component

Each one was type-checked (`effect-tsgo tsc` and `effect-tsgo vp check`), built (`vp build`), and used in the browser (`vp dev` + T3 preview).

| Component | Status | Browser evidence |
|---|---|---|
| base (cn, tokens, themes, Tailwind mapping) | VERIFIED | tokens and colours render, `cn`/tailwind-merge in the bundle |
| button | VERIFIED | "New artifact" trigger and Create/Cancel styled; `onPress` fires |
| input | VERIFIED | typed "Launch plan" into it, and the value reached the Model (shown in the toast) |
| dialog | VERIFIED | opens on the trigger with backdrop, focus lands in the input, closes on Create |
| toast | VERIFIED | `$.send(ToastProvider, RequestedAdd)` showed "Artifact created / Launch plan" with the success icon and close button |
| tabs | VERIFIED | Sharing → Danger zone switched the panel ("Nothing dangerous here.") |
| select | VERIFIED | popup opened over the trigger with a ✓ on Viewer; picking Owner put "Owner" in the trigger, `aria-expanded=false` |
| switch | VERIFIED | click set `aria-checked=true` |

The rest of the app also worked: the router (`/` ↔ `/settings`, Back returns to `/` and the per-page `<title>` updates), the `Query.Service` list from a fake `Context.Service` (a 400 ms delay, then 3 rows), and `<iframe sandbox="allow-scripts" srcdoc>` (its script ran and reported `origin=null`, so the origin is opaque). The console showed no errors.
Screenshots (saved by `preview_snapshot`):
- `/Users/levin/.t3/userdata/browser-artifacts/browser-screenshot-localhost-mx6bt1iq-f364f573.png` (list + iframe)
- `/Users/levin/.t3/userdata/browser-artifacts/browser-screenshot-localhost-mx6bt516-d73232b3.png` (dialog open)
- `/Users/levin/.t3/userdata/browser-artifacts/browser-screenshot-localhost-mx6bt9s2-0a1d6813.png` (toast)
- `/Users/levin/.t3/userdata/browser-artifacts/browser-screenshot-localhost-mx6btgy0-626dba7e.png` (settings: tabs, switch on, select open)

## Commands and results

| Command | Result |
|---|---|
| `effect-tsgo tsc -p tsconfig.json --noEmit` | exit 0 |
| `effect-tsgo vp check` | `All 24 files are correctly formatted` / `Found no warnings, lint errors, or type errors in 16 files` |
| an injected `const bad: number = "x"` | `x typescript(TS2322)`. The check does catch type errors. |
| `vp build` | `565 modules transformed`, JS 497 kB (169 kB gzip), CSS 74 kB (11 kB gzip), 151 ms |

Before the config fixes below, `vp check` reported these. None of them was a kit incompatibility:
1. **Formatting in 19 files.** Root cause: oxfmt's defaults (semicolons, width 100) differ from effectcn's source style. Fix: `fmt: { semi: false, printWidth: 120 }`, then `vp check --fix` once. Re-added components now diff cleanly against the registry.
2. **100 × `effecttsgo(unstable-api-usage)` warnings.** Root cause: every `effect/ui*` export is `@stability unstable` in 4.2, and the `recommended` preset flags each use. Fix: `"effecttsgo/unstable-api-usage": "off"`.
3. **One TS2353 in my app code:** `placeholder` is not in the kit's `InputProps` (`{ value; disabled? }`). Root cause: my misuse, not drift. Fix: `Input(h, {...}).attrs({ placeholder: "Title" })`.
4. **TS2591 in the rewrite script** (`node:fs`). Fix: `@types/node` plus `"types": ["vite/client", "node"]`.

## API differences: effectcn's kit vs effect 4.2's kit

effectcn targets the snapshot `@effect/ui-kit@9a74c827` (peers `effect ^4.1.6`, `@effect/ui ^0.0.0`). I downloaded that snapshot tarball and diffed its public `.d.ts` files, with comments stripped and import paths normalized, against `effect@4.2.0/dist/ui/kit` for the 7 modules effectcn uses:

| Module | Removed or changed | Added in 4.2 |
|---|---|---|
| Button, Input, Switch | none | none (0 lines) |
| Dialog, Tabs, Select | none | a trailing type argument on `Component.Headless<…>`: the headless component's internal Model (`mounted`, `started`, `openMethod`, …). `Headless` now has defaulted params `Model = unknown, Msg = unknown, L = {}` |
| Toast | none | the same Model type argument, plus optional props `swipeDistance?` and `swipeVelocity?` on `ToastProvider` |

Both kits have the same module list (no module exists in only one). Every 4.2 change is additive. effectcn reads parts through `Component.Headless.Parts<typeof X>`, which ignores the new type argument. **No fix is needed beyond the import rewrite.** [src: tarball diff + tsc]

Scope: I filtered every added line for props and parts (`Schema.optional`, `View.Part`, `?:`). The only new props are Toast's two, and nothing else surfaced outside the Model blocks. The diff covered `@effect/ui-kit` only. The `@effect/ui` and `@effect/ui/html` surface the wrappers use (`Component.Headless.Parts`, `Html.H`, `Html.Element`) was checked by tsc, not diffed.

The import mapping:

| effectcn writes | effect 4.2 |
|---|---|
| `@effect/ui-kit` | `effect/ui/kit` |
| `@effect/ui/html` | `effect/ui/html` |
| `@effect/ui` | `effect/ui` |

If a rewrite is missed, `vp check` fails anyway (`@effect/ui-kit` isn't installed, so TS2307), so no extra lint rule is needed.

## Working config

`pnpm-workspace.yaml` (the scaffold pinned the global `vp` 1.6.0; I bumped it by hand):
```yaml
catalog:
  vite: npm:@voidzero-dev/vite-plus-core@8.3.8001
  vite-plus: 1.8.0
overrides:
  vite@*: "catalog:"
```

`package.json`:
```json
{
  "type": "module",
  "imports": { "#ui/*": "./src/ui/*.ts", "#lib/*": "./src/lib/*.ts" },
  "scripts": {
    "dev": "vp dev",
    "build": "vp build",
    "check": "effect-tsgo vp check",
    "typecheck": "effect-tsgo tsc -p tsconfig.json --noEmit",
    "rewrite-imports": "node scripts/rewrite-ui-kit-imports.ts"
  },
  "dependencies": { "effect": "4.2.0", "tailwind-merge": "^3.7.2" },
  "devDependencies": {
    "@effect/tsgo": "0.74.1", "@tailwindcss/vite": "4.3.5", "tailwindcss": "4.3.5",
    "@types/node": "^26.6.11", "typescript": "7.0.2", "vite": "catalog:", "vite-plus": "catalog:"
  }
}
```
(`tailwind-merge` comes in through `@effectcn/base`. No `@effect/ui` or `@effect/ui-kit` is installed.)

`vite.config.ts`:
```ts
import tailwindcss from "@tailwindcss/vite"
import { recommended } from "@effect/tsgo/oxlint-presets"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [tailwindcss()],
  fmt: { semi: false, printWidth: 120 },
  lint: {
    extends: [recommended],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      // every effect/ui export is @stability unstable in 4.2; this rule would flag all of them
      "effecttsgo/unstable-api-usage": "off",
    },
    options: { typeAware: true, typeCheck: true },
  },
})
```

`tsconfig.json` (the key options; the rest is the Vite+ vanilla-ts default):
```jsonc
{
  "compilerOptions": {
    "target": "es2023", "module": "esnext", "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "types": ["vite/client", "node"], "moduleResolution": "bundler",
    "allowImportingTsExtensions": true, "verbatimModuleSyntax": true, "noEmit": true, "skipLibCheck": true,
    "strict": true, "exactOptionalPropertyTypes": true,
    "plugins": [{ "name": "@effect/language-service", "diagnostics": false }]
  },
  "include": ["src", "scripts"]
}
```
I dropped the template's `erasableSyntaxOnly`. Nothing here needs it, so it can come back.

`components.json` (from the effectcn docs, unchanged):
```json
{
  "style": "base-nova",
  "tailwind": { "css": "src/styles/tailwind.css", "baseColor": "neutral" },
  "aliases": { "components": "#ui", "ui": "#ui", "lib": "#lib", "utils": "#lib/cn" },
  "registries": { "@effectcn": "https://www.effectcn.com/r/{name}.json" }
}
```
Start `src/styles/tailwind.css` as `@import "tailwindcss";`. `shadcn add @effectcn/base` rewrites it with the token imports, `@custom-variant dark` and the `@theme inline` mapping.

Install plus rewrite:
```bash
CI=1 pnpm dlx shadcn@4.23.1 add @effectcn/base @effectcn/button @effectcn/input @effectcn/dialog \
  @effectcn/tabs @effectcn/toast @effectcn/select @effectcn/switch --yes
vp run rewrite-imports      # 7 files rewritten; a second run changes 0
effect-tsgo vp check --fix  # one-time reformat to the fmt settings above
```

## Rewrite script (`scripts/rewrite-ui-kit-imports.ts`, runs on Node 26 type stripping)

```ts
// Rewrites effectcn's snapshot imports to the Effect UI that ships in effect >= 4.2.
//   "@effect/ui-kit"      -> "effect/ui/kit"
//   "@effect/ui/html..."  -> "effect/ui/html..."
//   "@effect/ui"          -> "effect/ui"
// Usage: node scripts/rewrite-ui-kit-imports.ts [dir ...]   (default: src)
// Idempotent: a second run changes nothing.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const specifier = /(["'])@effect\/ui(-kit)?((?:\/[\w./-]+)?)\1/g

const rewrite = (source: string): string =>
  source.replace(specifier, (_match, quote: string, kit: string | undefined, subpath: string) =>
    kit === undefined ? `${quote}effect/ui${subpath}${quote}` : `${quote}effect/ui/kit${subpath}${quote}`,
  )

const walk = (path: string): ReadonlyArray<string> =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) => (name === "node_modules" ? [] : walk(join(path, name))))
    : /\.(m?ts|tsx|m?js)$/.test(path)
      ? [path]
      : []

const roots = process.argv.slice(2)
let changed = 0
for (const file of (roots.length === 0 ? ["src"] : roots).flatMap(walk)) {
  const before = readFileSync(file, "utf8")
  const after = rewrite(before)
  if (after !== before) {
    writeFileSync(file, after)
    changed++
    console.log(`rewrote ${file}`)
  }
}
console.log(`${changed} file(s) changed`)
```

## App shape (what was exercised)

- `src/routes.ts`: `Route.union({ Artifacts: "/", Settings: "/settings", NotFound: "/*" })`.
- `src/Artifacts.ts`: a fake `Context.Service` with `layerFake`, plus `ListArtifacts extends Query.Service` (staleTime 30 s).
- `src/App.ts`: the root holds the route and follows it with `Router.subscription`. Its view is `ToastProvider(h, { view: tp => … AppRoute.match(…) … Toaster(h, tp) })` with the effectcn `Toaster`. The nav links use `buttonVariants({ variant: "ghost" })`.
- `src/pages/ArtifactsPage.ts`: `queries: { artifacts: { query: ListArtifacts, args: () => ({}) } }` and `AsyncResult.match`. A kit `Dialog` drawn with the effectcn `DialogBackdrop/Viewport/Popup/Header/Title/Description/Footer/CloseIcon`, plus `Input` and `Button`. Create does `$.evolve({ open: false }).send(ToastProvider, { _tag: "RequestedAdd", … })`. Also `h.iframe.attrs({ sandbox: "allow-scripts", srcdoc })`.
- `src/pages/SettingsPage.ts`: kit `Tabs`/`Select` drawn with effectcn parts, and the effectcn `Switch`/`SwitchLabel`.
- `src/main.ts`: `BrowserHost.mount(App, Router.props(AppRoute), el).pipe(Layer.provide(BrowserRouter.layer({ routes: AppRoute })))`, then `Layer.launch` and `Effect.runFork`. The 4.2 names match the effectcn docs (`BrowserHost` and `BrowserRouter` from `effect/ui/html`).

Usage notes:
- Kit components are controlled. Open state, value, tab and checked live in your Model, and `onEmit` must handle every event (return `undefined` to ignore one).
- effectcn wraps the headless *parts*, not the components. You still call the kit's `Dialog(h, {...})`, `Tabs(h, {...})` and `Select(h, {...})` from `effect/ui/kit`, then pass the `parts` to effectcn helpers. Only Button, Input and Switch are full wrappers.

## Recommendation

**Use effectcn on `effect/ui/kit`, vendored as source, with the rewrite script as a step after every `shadcn add`.** [inf, based on the src facts above]

- It costs one idempotent script, and `vp check` fails loudly when the script is skipped. The kit's surface for these components is identical or additive.
- effectcn supplies what writing our own Tailwind classes would cost us: tokens, 13 themes, dark mode, and the state styling for `data-[starting-style]`, `data-[ending-style]`, toast stacking variables, select alignment, the tab indicator and so on. The toast stack alone is dozens of class strings tuned to the kit's CSS variables.
- The files are ours after `add`, so registry drift can't break a build. Re-adding a component is a diff we review.

Risks:
- effectcn pins its docs to `effect@4.1.6` plus the snapshot. A future effectcn release may target a newer kit than ours, or adopt `effect/ui/kit` itself, which would make the script a no-op.
- The `github.com/Effect-TS/effectcn` repo is empty and the site says it is unaffiliated, so effectcn has a bus factor.
- Everything under `effect/ui` is `@stability unstable`. Pin `effect` exactly.
- effectcn has no Table or Card, the same gap as the kit. We would write those two with plain Tailwind and the same tokens.

Only if effectcn is abandoned: fall back to `effect/ui/kit` with our own classes, starting from the vendored effectcn files already in the repo.
