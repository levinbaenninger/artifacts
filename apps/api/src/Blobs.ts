import * as Http from "@artifacts/domain"
import type { Kind, Sha256, Version } from "@artifacts/domain"
import { BlobStore } from "@artifacts/domain/Library/BlobStore"
import { Clock, Context, Effect, Layer } from "effect"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const contentTypes: Record<Kind, string> = {
  html: "text/html; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"

/** 16 characters of [a-z0-9]. Bytes >= 252 are redrawn so every character is equally likely. */
export const newArtifactId = () => {
  let id = ""
  while (id.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 252 && id.length < 16) id += ID_ALPHABET[byte % 36]
    }
  }
  return Http.ArtifactId.make(id)
}

/** The UTF-8 bytes of `content`, or 413 before anything is stored. */
export const encode = (content: string) => {
  const bytes = new TextEncoder().encode(content)
  return bytes.byteLength > Http.MAX_CONTENT_BYTES
    ? Effect.fail(new Http.ContentTooLarge({ maxBytes: Http.MAX_CONTENT_BYTES, actualBytes: bytes.byteLength }))
    : Effect.succeed(bytes)
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("")

/** R2 key: content-addressed inside the artifact, so a retried put is a no-op and delete is one prefix. */
const objectKey = (id: Http.ArtifactId, sha256: string) => `artifacts/${id}/${sha256}`

/** Version bytes, stored before the command that names them by digest. */
export class Blobs extends Context.Service<
  Blobs,
  {
    readonly put: (
      id: Http.ArtifactId,
      kind: Kind,
      bytes: Uint8Array,
    ) => Effect.Effect<{ readonly sha256: Sha256; readonly sizeBytes: number }>
    /** Takes back a put whose command the model refused. */
    readonly remove: (id: Http.ArtifactId, sha256: Sha256) => Effect.Effect<void>
  }
>()("artifacts/Blobs") {
  static readonly layer = Layer.effect(
    Blobs,
    Effect.map(RuntimeEnv, (env) =>
      Blobs.of({
        put: Effect.fn("Blobs.put")(function* (id, kind, bytes) {
          const sha256 = Http.Sha256.make(hex(yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes))))
          yield* Effect.promise(() =>
            env().BUCKET.put(objectKey(id, sha256), bytes, { httpMetadata: { contentType: contentTypes[kind] } }),
          )
          return { sha256, sizeBytes: bytes.byteLength }
        }),
        remove: (id, sha256) => Effect.promise(() => env().BUCKET.delete(objectKey(id, sha256))),
      }),
    ),
  )
}

/** The model's port: a deleted artifact's bytes leave R2. Removing twice is harmless. */
export const R2BlobStore = Layer.effect(
  BlobStore,
  Effect.map(RuntimeEnv, (env) =>
    BlobStore.of({
      removeAll: (id) =>
        Effect.promise(async () => {
          const bucket = env().BUCKET
          let cursor: string | undefined
          do {
            const page = await bucket.list({ prefix: `artifacts/${id}/`, ...(cursor ? { cursor } : {}) })
            if (page.objects.length > 0) await bucket.delete(page.objects.map((o) => o.key))
            cursor = page.truncated ? page.cursor : undefined
          } while (cursor)
        }),
    }),
  ),
)

/** A signed, short-lived URL for one version on the content origin. */
export const contentLink = Effect.fn("contentLink")(function* (
  env: Cloudflare.Env,
  claims: {
    readonly artifactId: Http.ArtifactId
    readonly version: Version
    readonly kind: Kind
    readonly sha256: Sha256
  },
) {
  const exp = Math.floor((yield* Clock.currentTimeMillis) / 1000) + Http.ContentUrl.TTL_SECONDS
  const path = yield* Effect.promise(() => Http.ContentUrl.sign(env.CONTENT_SIGNING_KEY, { ...claims, exp }))
  return new Http.ContentLink({
    version: claims.version,
    url: new URL(path, env.CONTENT_URL).href,
    expiresAt: exp * 1000,
  })
})
