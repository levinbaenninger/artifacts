import { describe, expect, it } from "vite-plus/test"
import { ArtifactId, ContentUrl, Sha256, Version } from "@artifacts/domain"
import content from "../src/worker.ts"

const key = "test-signing-key"
const id = ArtifactId.make("abcdefghij012345")
const sha256 = Sha256.make("a".repeat(64))

const signedUrl = async () =>
  new URL(
    await ContentUrl.sign(key, {
      artifactId: id,
      version: Version.make(1),
      kind: "html",
      sha256,
      exp: Math.floor(Date.now() / 1000) + 60,
    }),
    "https://content.example",
  ).href

/** A bucket where the delete sweep lands while the object read is in flight, and a losing publish restores the bytes. */
const bucketDeletedDuringRead = () => {
  const keys = new Set([ContentUrl.objectKey(id, sha256)])
  return {
    get: async (k: string) => {
      const body = keys.has(k) ? "<p>old</p>" : undefined
      keys.add(ContentUrl.tombstoneKey(id))
      return body === undefined ? null : { body, text: async () => body }
    },
    head: async (k: string) => (keys.has(k) ? {} : null),
  }
}

describe("content worker", () => {
  it("a read that overlaps a delete never serves the bytes", async () => {
    const env = { BUCKET: bucketDeletedDuringRead(), CONTENT_SIGNING_KEY: key } as never
    const response = await content.fetch(new Request(await signedUrl()), env)
    expect(response.status).toBe(404)
  })
})
