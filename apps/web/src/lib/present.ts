import type { ArtifactId, Kind, Visibility } from "@artifacts/domain"

/** Re-fetch a signed content link this long before it expires. */
export const REFRESH_MARGIN_MS = 60_000
/** The query cache rejects refetch intervals under one second. */
const MIN_REFRESH_MS = 1_000

/** How long to wait before re-fetching a view whose content link expires at `expiresAt` (epoch ms). */
export const refreshDelayMs = (expiresAt: number, now: number): number =>
  Math.max(MIN_REFRESH_MS, expiresAt - now - REFRESH_MARGIN_MS)

/** Too close to expiry to start loading: the iframe may not finish its request in time. */
const LIVE_MARGIN_MS = 5_000

/**
 * Whether a content link may still be loaded. A cached view can hold a dead link (the cache serves it while the
 * refetch runs), and an iframe that loaded one keeps the 403.
 */
export const isLinkLive = (expiresAt: number, now: number): boolean => expiresAt - now > LIVE_MARGIN_MS

export const kindLabel = (kind: Kind): string => (kind === "html" ? "HTML" : "Markdown")

export const visibilityLabel = (visibility: Visibility): string => (visibility === "private" ? "Private" : "Link")

export const shareUrl = (origin: string, id: ArtifactId): string => `${origin}/s/${id}`

/** Only same-origin paths survive a sign-in redirect; anything else goes home. */
export const safeNext = (next: string | undefined): string =>
  next !== undefined && /^\/(?![/\\])/.test(next) ? next : "/"

const units: ReadonlyArray<readonly [limit: number, size: number, unit: string]> = [
  [60 * 60_000, 60_000, "min"],
  [24 * 60 * 60_000, 60 * 60_000, "h"],
  [30 * 24 * 60 * 60_000, 24 * 60 * 60_000, "d"],
]

export const formatRelative = (then: number, now: number): string => {
  const elapsed = Math.max(0, now - then)
  if (elapsed < 60_000) return "just now"
  for (const [limit, size, unit] of units) {
    if (elapsed < limit) return `${Math.floor(elapsed / size)} ${unit} ago`
  }
  return new Date(then).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" })
}

export const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`

export const publishSnippets = (origin: string) => ({
  curl: [
    `curl -X POST ${origin}/api/artifacts \\`,
    `  -H "Authorization: Bearer $ARTIFACTS_TOKEN" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"title":"Hello","kind":"html","content":"<h1>Hello</h1>"}'`,
  ].join("\n"),
  cli: [`artifacts login --url ${origin}`, "artifacts publish page.html"].join("\n"),
})
