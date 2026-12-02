import { describe, expect, it } from "vite-plus/test"
import { ArtifactId, Sha256, Version } from "../src/Api.ts"
import { sign, TTL_SECONDS, verify, type Claims } from "../src/ContentUrl.ts"

const key = "test-signing-key"
const now = 1_800_000_000
const claims: Claims = {
  artifactId: ArtifactId.make("abcdefgh12345678"),
  version: Version.make(1),
  kind: "html",
  sha256: Sha256.make("0123456789abcdef".repeat(4)),
  exp: now + TTL_SECONDS,
}
const signed = async () => new URL(await sign(key, claims), "https://content.example")

describe("ContentUrl", () => {
  it("uses the documented URL format", async () => {
    const url = await signed()
    expect(url.pathname).toBe("/a/abcdefgh12345678/1")
    expect([...url.searchParams.keys()]).toEqual(["k", "h", "e", "s"])
    expect(url.searchParams.get("s")).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it("round-trips", async () => {
    expect(await verify(key, await signed(), now)).toEqual(claims)
    expect(await verify(key, (await signed()).href, now)).toEqual(claims)
  })

  const tamper: ReadonlyArray<readonly [string, (url: URL) => void]> = [
    ["artifactId", (u) => (u.pathname = "/a/abcdefgh12345679/1")],
    ["version", (u) => (u.pathname = "/a/abcdefgh12345678/2")],
    ["kind", (u) => u.searchParams.set("k", "markdown")],
    ["sha256", (u) => u.searchParams.set("h", "1" + claims.sha256.slice(1))],
    ["exp", (u) => u.searchParams.set("e", String(claims.exp + 1))],
    [
      "signature",
      (u) => {
        const s = u.searchParams.get("s")!
        u.searchParams.set("s", (s[0] === "A" ? "B" : "A") + s.slice(1))
      },
    ],
  ]
  it.each(tamper)("tampered %s → forbidden", async (_, mutate) => {
    const url = await signed()
    mutate(url)
    expect(await verify(key, url, now)).toBe("forbidden")
  })

  it("wrong key → forbidden", async () => {
    expect(await verify("other-key", await signed(), now)).toBe("forbidden")
  })

  it("expired → forbidden", async () => {
    expect(await verify(key, await signed(), claims.exp)).toBe("forbidden")
    expect(await verify(key, await signed(), claims.exp - 1)).toEqual(claims)
  })

  it.each([
    ["not a URL", "garbage"],
    ["wrong path", "https://content.example/x/abcdefgh12345678/1?k=html"],
    ["no query", "https://content.example/a/abcdefgh12345678/1"],
    ["bad id", "https://content.example/a/NOT-AN-ID/1?k=html&h=00&e=1&s=x"],
  ])("garbage (%s) → malformed", async (_, url) => {
    expect(await verify(key, url, now)).toBe("malformed")
  })

  it.each([
    ["version 0", (u: URL) => (u.pathname = "/a/abcdefgh12345678/0")],
    ["leading zero", (u: URL) => (u.pathname = "/a/abcdefgh12345678/01")],
    ["unknown kind", (u: URL) => u.searchParams.set("k", "pdf")],
    ["uppercase sha", (u: URL) => u.searchParams.set("h", claims.sha256.toUpperCase())],
    ["non-numeric exp", (u: URL) => u.searchParams.set("e", "soon")],
    ["short signature", (u: URL) => u.searchParams.set("s", u.searchParams.get("s")!.slice(1))],
  ])("malformed field (%s) → malformed", async (_, mutate) => {
    const url = await signed()
    mutate(url)
    expect(await verify(key, url, now)).toBe("malformed")
  })
})
