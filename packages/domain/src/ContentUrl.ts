import { Schema } from "effect"
import { ArtifactId, Kind, Sha256, Version } from "./Api.ts"

/** The R2 key of the bytes a content URL names: content-addressed inside the artifact's prefix. */
export const objectKey = (artifactId: string, sha256: string) => `artifacts/${artifactId}/${sha256}`

/**
 * Written when the artifact is deleted, before its bytes are removed, and never removed itself (ids are not reused).
 * While it exists the content origin serves nothing under the artifact, even bytes a losing publish stores again.
 */
export const tombstoneKey = (artifactId: string) => `artifacts/${artifactId}/.deleted`

/** Lifetime of a signed content URL. */
export const TTL_SECONDS = 600

export const Claims = Schema.Struct({
  artifactId: ArtifactId,
  version: Version,
  kind: Kind,
  sha256: Sha256,
  /** Expiry in unix seconds. */
  exp: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type Claims = typeof Claims.Type

const isClaims = Schema.is(Claims)
const encoder = new TextEncoder()

const canonical = (c: Claims) => encoder.encode(`v1\n${c.artifactId}\n${c.version}\n${c.kind}\n${c.sha256}\n${c.exp}`)

const importKey = (key: string) =>
  crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

// An HMAC-SHA256 tag is 32 bytes: 43 base64url characters. Re-encoding rejects non-canonical trailing bits.
const fromBase64Url = (s: string | null) => {
  if (s === null || !/^[A-Za-z0-9_-]{43}$/.test(s)) return undefined
  const bytes = Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (ch) => ch.charCodeAt(0))
  return toBase64Url(bytes) === s ? bytes : undefined
}

const parseDecimal = (s: string | null | undefined) =>
  s != null && /^(0|[1-9][0-9]{0,15})$/.test(s) ? Number(s) : undefined

/**
 * Signs `claims` and returns the path and query of the content URL, `/a/{id}/{version}?k=…&h=…&e=…&s=…`.
 * Resolve it against `CONTENT_URL`.
 */
export const sign = async (key: string, claims: Claims): Promise<string> => {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await importKey(key), canonical(claims)))
  const query = new URLSearchParams({ k: claims.kind, h: claims.sha256, e: String(claims.exp), s: toBase64Url(sig) })
  return `/a/${claims.artifactId}/${claims.version}?${query.toString()}`
}

/** `malformed` when the URL does not parse; `forbidden` when the signature is wrong or `exp <= nowSeconds`. */
export const verify = async (
  key: string,
  url: string | URL,
  nowSeconds: number,
): Promise<Claims | "malformed" | "forbidden"> => {
  const parsed = typeof url === "string" ? URL.parse(url) : url
  const path = parsed && /^\/a\/([^/]+)\/([^/]+)$/.exec(parsed.pathname)
  if (!parsed || !path) return "malformed"
  const query = parsed.searchParams
  const claims = {
    artifactId: path[1],
    version: parseDecimal(path[2]),
    kind: query.get("k"),
    sha256: query.get("h"),
    exp: parseDecimal(query.get("e")),
  }
  const sig = fromBase64Url(query.get("s"))
  if (!isClaims(claims) || !sig) return "malformed"
  const valid = await crypto.subtle.verify("HMAC", await importKey(key), sig, canonical(claims))
  return valid && claims.exp > nowSeconds ? claims : "forbidden"
}
