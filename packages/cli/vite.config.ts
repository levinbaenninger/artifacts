import { defineConfig } from "vite-plus"

// One self-contained file: the web app serves it at /cli/artifacts.mjs, so only node: builtins stay external.
export default defineConfig({
  pack: {
    minify: true,
    deps: {
      alwaysBundle: [/^effect(\/|$)/, /^@effect\/platform-node(\/|$)/],
      onlyBundle: ["effect", "@effect/platform-node", "@effect/platform-node-shared"],
    },
  },
})
