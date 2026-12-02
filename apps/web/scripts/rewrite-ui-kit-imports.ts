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
