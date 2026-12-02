import { ArtifactId } from "@artifacts/domain"
import { describe, expect, it } from "vite-plus/test"
import {
  formatRelative,
  isLinkLive,
  kindLabel,
  publishSnippets,
  REFRESH_MARGIN_MS,
  refreshDelayMs,
  safeNext,
  shareUrl,
  visibilityLabel,
} from "../src/lib/present.ts"

const now = 1_800_000_000_000
const minute = 60_000

describe("refreshDelayMs", () => {
  it("refetches a fresh 600 s link one margin before it expires", () => {
    expect(refreshDelayMs(now + 600_000, now)).toBe(600_000 - REFRESH_MARGIN_MS)
  })
  it("refetches at the one-second floor when the link is inside the margin or already expired", () => {
    expect(refreshDelayMs(now + REFRESH_MARGIN_MS - 1, now)).toBe(1_000)
    expect(refreshDelayMs(now - 5 * minute, now)).toBe(1_000)
  })
})

describe("labels", () => {
  it("names each kind and visibility", () => {
    expect([kindLabel("html"), kindLabel("markdown")]).toEqual(["HTML", "Markdown"])
    expect([visibilityLabel("private"), visibilityLabel("link")]).toEqual(["Private", "Link"])
  })
})

describe("safeNext", () => {
  it("keeps same-origin paths", () => {
    expect(safeNext("/a/abcdefgh12345678?v=2")).toBe("/a/abcdefgh12345678?v=2")
    expect(safeNext("/settings/keys")).toBe("/settings/keys")
  })
  it("sends everything else home", () => {
    for (const next of [
      undefined,
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
    ]) {
      expect(safeNext(next)).toBe("/")
    }
  })
})

describe("formatRelative", () => {
  it("rounds down to the largest whole unit", () => {
    expect(formatRelative(now - 30_000, now)).toBe("just now")
    expect(formatRelative(now - 12 * minute, now)).toBe("12 min ago")
    expect(formatRelative(now - 5 * 60 * minute, now)).toBe("5 h ago")
    expect(formatRelative(now - 3 * 24 * 60 * minute, now)).toBe("3 d ago")
  })
  it("treats a timestamp from the future as just now", () => {
    expect(formatRelative(now + minute, now)).toBe("just now")
  })
  it("falls back to a date after a month", () => {
    expect(formatRelative(now - 40 * 24 * 60 * minute, now)).toMatch(/\d{4}/)
  })
})

describe("share and publish text", () => {
  it("builds the share URL from the origin", () => {
    expect(shareUrl("https://web.example", ArtifactId.make("abcdefgh12345678"))).toBe(
      "https://web.example/s/abcdefgh12345678",
    )
  })
  it("points the snippets at this origin with a CreateArtifact body", () => {
    const { curl, cli } = publishSnippets("https://web.example")
    expect(curl).toContain("curl -X POST https://web.example/api/artifacts")
    expect(curl).toContain('"kind":"html"')
    expect(cli).toContain("artifacts login --url https://web.example")
  })
})

describe("isLinkLive", () => {
  it("loads a link with time to spare and refuses one that is expired or about to", () => {
    expect(isLinkLive(now + 600_000, now)).toBe(true)
    expect(isLinkLive(now + 2_000, now)).toBe(false)
    expect(isLinkLive(now - 1, now)).toBe(false)
  })
})
