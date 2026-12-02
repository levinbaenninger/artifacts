import { recommended } from "@effect/tsgo/oxlint-presets"
import { defineConfig } from "vite-plus"

export default defineConfig({
  fmt: {
    semi: false,
    printWidth: 120,
    ignorePatterns: ["spikes/**", "docs/**", "pnpm-lock.yaml", "apps/api/migrations/**"],
  },
  lint: {
    extends: [recommended],
    ignorePatterns: ["spikes/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      // every effect/ui export is @stability unstable in 4.2; this rule would flag all of them
      "effecttsgo/unstable-api-usage": "off",
    },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        // Frozen contract (docs/plan.md §4): changing it needs its own PR. Version's Int check rejects NaN and
        // Infinity (see Api.test.ts). Branding its classes is left to that PR.
        files: ["packages/domain/src/Api.ts"],
        rules: { "effecttsgo/schema-class-missing-brand": "off", "effecttsgo/schema-number": "off" },
      },
    ],
  },
  test: { include: ["apps/**/*.test.ts", "packages/**/*.test.ts"] },
  staged: { "*": "effect-tsgo vp check --fix" },
  run: {
    cache: true,
    tasks: { check: "effect-tsgo vp check" },
  },
})
