import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig, type Plugin } from "vite-plus"

const CLI_PATH = "/cli/artifacts.mjs"

// Packs packages/cli into one self-contained file. It packs into a fresh temp dir, not packages/cli/dist, so a
// parallel `vp run -r build` of the CLI never races it. Alchemy runs this config directly, never package scripts.
const packCli = (cliDir: string): Buffer => {
  const vp = join(dirname(createRequire(import.meta.url).resolve("vite-plus/package.json")), "bin", "vp")
  const outDir = mkdtempSync(join(tmpdir(), "artifacts-cli-"))
  try {
    execFileSync(process.execPath, [vp, "pack", "--out-dir", outDir, "--logLevel", "warn"], {
      cwd: cliDir,
      stdio: "inherit",
    })
    return readFileSync(join(outDir, "index.mjs"))
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

// Serves the CLI at /cli/artifacts.mjs: emitted as a static asset by `vite build`, packed per request in dev.
const cliDownload = (): Plugin => {
  let cliDir = ""
  return {
    name: "artifacts:cli-download",
    configResolved: (config) => {
      cliDir = join(config.root, "../../packages/cli")
    },
    configureServer: (server) => {
      server.middlewares.use(CLI_PATH, (_req, res) => {
        res.setHeader("content-type", "text/javascript; charset=utf-8")
        res.end(packCli(cliDir))
      })
    },
    generateBundle(_options, _bundle) {
      if (this.environment.name !== "client") return
      this.emitFile({ type: "asset", fileName: CLI_PATH.slice(1), source: packCli(cliDir) })
    },
  }
}

export default defineConfig({
  plugins: [cliDownload(), tailwindcss()],
})
