import { ConfigProvider, Effect, Exit } from "effect"
import { describe, expect, it } from "vite-plus/test"
import { deployedWebHost } from "../src/Resources.ts"

const resolve = (env: Record<string, string>) =>
  Effect.runSyncExit(deployedWebHost("pr-12").parse(ConfigProvider.fromEnvRecord(env)))

describe("deployedWebHost", () => {
  it("is exactly the web Worker on this account's workers.dev subdomain", () => {
    expect(resolve({ CLOUDFLARE_WORKERS_SUBDOMAIN: "acme" })).toEqual(
      Exit.succeed("artifacts-pr-12-web.acme.workers.dev"),
    )
  })

  it("fails the deploy without a subdomain, or with one that is not a plain label", () => {
    for (const env of [{}, { CLOUDFLARE_WORKERS_SUBDOMAIN: "" }, { CLOUDFLARE_WORKERS_SUBDOMAIN: "*" }]) {
      const exit = resolve(env)
      expect(Exit.isFailure(exit)).toBe(true)
      expect(String(exit)).toContain("CLOUDFLARE_WORKERS_SUBDOMAIN")
    }
  })
})
