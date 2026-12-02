import { ContentUrl } from "@artifacts/domain"
import { marked } from "marked"

interface Env {
  readonly BUCKET: R2Bucket
  readonly CONTENT_SIGNING_KEY: string
}

/** Each document gets an opaque origin, so artifacts cannot read each other's storage or any cookie. */
const SANDBOX = "sandbox allow-scripts allow-popups allow-forms allow-modals"

const baseHeaders = {
  "X-Content-Type-Options": "nosniff",
  // The signed URL is a bearer credential for ten minutes; it must not leak through Referer.
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
}

const STYLE = `
:root { color-scheme: light dark; font: 16px/1.6 system-ui, sans-serif; }
body { max-width: 72ch; margin: 2rem auto; padding: 0 1rem; }
pre, code { font-family: ui-monospace, monospace; font-size: 0.9em; }
pre { padding: 1rem; overflow-x: auto; background: color-mix(in srgb, currentColor 6%, transparent); border-radius: 6px; }
table { border-collapse: collapse; } th, td { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: 0.3rem 0.6rem; }
img { max-width: 100%; }
blockquote { margin-left: 0; padding-left: 1rem; border-left: 3px solid color-mix(in srgb, currentColor 25%, transparent); }
`

const renderMarkdown = (markdown: string) =>
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>${STYLE}</style></head>
<body>${marked.parse(markdown, { async: false })}</body></html>`

const error = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  })

/** The untrusted-content origin. Verifies the signed URL and serves the R2 object; it never reads D1. */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") return error(405, "method not allowed")
    const now = Math.floor(Date.now() / 1000)
    const claims = await ContentUrl.verify(env.CONTENT_SIGNING_KEY, request.url, now)
    if (claims === "malformed") return error(400, "malformed content url")
    if (claims === "forbidden") return error(403, "forbidden")
    const object = await env.BUCKET.get(ContentUrl.objectKey(claims.artifactId, claims.sha256))
    if (object === null) return error(404, "not found")
    // Checked after the read: bytes a losing publish restores after the delete sweep are never served, because the
    // sweep writes the tombstone before it removes anything and the tombstone is never removed.
    if ((await env.BUCKET.head(ContentUrl.tombstoneKey(claims.artifactId))) !== null) return error(404, "not found")
    const body = claims.kind === "html" ? object.body : renderMarkdown(await object.text())
    return new Response(body, {
      headers: {
        ...baseHeaders,
        "Content-Security-Policy": SANDBOX,
        "Content-Type": "text/html; charset=utf-8",
        // A delete must take effect at once, so no browser may reuse a response.
        "Cache-Control": "private, no-store",
      },
    })
  },
}
