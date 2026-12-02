// The public HttpApi's real handlers over the model hosted in memory: what scripts/smoke.ts checks of the artifact
// endpoints, without workerd. The test stubs only what needs Cloudflare: a bearer token names the user, R2 is a map,
// and the library lives in memory.
import * as Domain from "@alchemy.run/domain"
import { Api, ArtifactId, Authentication, ContentUrl, CurrentUser, Unauthorized, UserId } from "@artifacts/domain"
import { ArtifactNotFound } from "@artifacts/domain/Artifact/ArtifactNotFound.rejection"
import { SharedArtifact, SharedArtifactLive } from "@artifacts/domain/Artifact/SharedArtifact.view"
import { Artifacts, ArtifactsHandlers } from "@artifacts/domain/Artifacts.model"
import { LibraryStore, MemoryLibraryStore } from "@artifacts/domain/Library/LibraryStore"
import { Effect, Layer, Redacted } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { afterEach, describe, expect, it } from "vite-plus/test"
import content from "../../content/src/worker.ts"
import { Blobs, R2BlobStore } from "../src/Blobs.ts"
import { AccountLive } from "../src/handlers/account.ts"
import { ArtifactsLive } from "../src/handlers/artifacts.ts"
import { MetaLive } from "../src/handlers/meta.ts"
import { ShareLive } from "../src/handlers/share.ts"
import { RuntimeEnv } from "../src/RuntimeEnv.ts"

const SIGNING_KEY = "test-signing-key"
const CONTENT_URL = "http://content.test"

/**
 * R2, as the api and the content Worker use it. `hooks.before` runs ahead of each put and `hooks.after` once it
 * landed, to force an interleaving.
 */
const memoryBucket = (
  objects: Map<string, Uint8Array>,
  hooks: { readonly before: () => Promise<void>; readonly after: () => Promise<void> },
) =>
  ({
    put: async (key: string, bytes: Uint8Array) => {
      await hooks.before()
      objects.set(key, bytes)
      await hooks.after()
    },
    head: async (key: string) => (objects.has(key) ? { key } : null),
    get: async (key: string) => {
      const bytes = objects.get(key)
      return bytes === undefined ? null : { body: bytes, text: async () => new TextDecoder().decode(bytes) }
    },
    list: async ({ prefix }: { prefix: string }) => ({
      objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      truncated: false,
    }),
    delete: async (keys: string | ReadonlyArray<string>) => [keys].flat().forEach((key) => objects.delete(key)),
  }) as unknown as R2Bucket

/** `Bearer <name>` is the user `<name>`; no bearer is 401. */
const AuthenticationByName = Layer.succeed(
  Authentication,
  Authentication.of({
    bearer: (httpEffect, { credential }) => {
      const name = Redacted.value(credential)
      if (name === "") return Effect.fail(new Unauthorized({ message: "no session" }))
      const user = CurrentUser.of({ id: UserId.make(name), email: `${name}@example.com`, name, via: "apiKey" })
      return Effect.provideService(httpEffect, CurrentUser, user)
    },
  }),
)

const handlers: Array<{ readonly dispose: () => Promise<void> }> = []
afterEach(() => Promise.all(handlers.splice(0).map((h) => h.dispose())))

/**
 * The library as a reader can find it while an artifact is created: projections take one event per batch, so the
 * row from `ArtifactCreated` (version 0) lands before `VersionPublished` raises it to 1.
 */
const halfCreated = {
  id: ArtifactId.make("halfhalfhalfhalf"),
  ownerId: UserId.make("sam"),
  title: "Half",
  kind: "html",
  visibility: "private",
  latestVersion: 0,
  createdAt: 0,
  updatedAt: 0,
} as const
const LibraryMidCreate = Layer.effect(
  LibraryStore,
  Effect.map(LibraryStore, (store) =>
    LibraryStore.of({
      ...store,
      ownedBy: (ownerId, page) =>
        store
          .ownedBy(ownerId, page)
          .pipe(
            Effect.map((found) =>
              ownerId === halfCreated.ownerId ? { ...found, entries: [halfCreated, ...found.entries] } : found,
            ),
          ),
    }),
  ),
).pipe(Layer.provide(MemoryLibraryStore))

/** The share view as a reader meets it when the owner revokes the link between its `get` and its `list`. */
const SharedArtifactRevokedMidRead = SharedArtifact.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, shared) {
      if (request.mode === "list" || shared?.visibility !== "link") {
        return yield* new ArtifactNotFound({ id: request.key.id })
      }
    }),
  ),
)

const world = (
  options: { readonly library?: Layer.Layer<LibraryStore>; readonly sharedArtifact?: typeof SharedArtifactLive } = {},
) => {
  const { library = MemoryLibraryStore, sharedArtifact = SharedArtifactLive } = options
  const objects = new Map<string, Uint8Array>()
  const nextPut: { before?: () => Promise<void>; after?: () => Promise<void> } = {}
  const once = (slot: "before" | "after") => () => {
    const hook = nextPut[slot]
    delete nextPut[slot]
    return hook?.() ?? Promise.resolve()
  }
  const env = {
    BUCKET: memoryBucket(objects, { before: once("before"), after: once("after") }),
    CONTENT_SIGNING_KEY: SIGNING_KEY,
    CONTENT_URL,
    AUTH_MODE: "password",
    SIGNUP_ALLOWED_EMAILS: "*",
  } as unknown as Cloudflare.Env
  const runtimeEnv = Layer.succeed(RuntimeEnv, () => env)
  const hosted = Artifacts.layer(Layer.merge(ArtifactsHandlers, sharedArtifact)).pipe(
    Layer.provide(Layer.mergeAll(library, R2BlobStore, Domain.InMemory)),
    Layer.provideMerge(Blobs.layer),
    Layer.provideMerge(runtimeEnv),
  )
  const app = HttpApiBuilder.layer(Api).pipe(
    Layer.provide([AccountLive, ArtifactsLive, ShareLive, MetaLive]),
    Layer.provide(AuthenticationByName),
    Layer.provideMerge(hosted),
    Layer.provide(HttpServer.layerServices),
  )
  const web = HttpRouter.toWebHandler(app, { disableLogger: true })
  handlers.push(web)
  const call = async (method: string, path: string, options: { as?: string; body?: unknown } = {}) => {
    const headers = new Headers()
    if (options.as !== undefined) headers.set("authorization", `Bearer ${options.as}`)
    if (options.body !== undefined) headers.set("content-type", "application/json")
    const init = { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) }
    const response = await web.handler(new Request(new URL(`/api${path}`, "http://api.test"), init))
    const text = await response.text()
    return { status: response.status, body: text === "" ? undefined : JSON.parse(text) }
  }
  /** Runs `hook` once, before the next R2 put lands. */
  const beforeNextPut = (hook: () => Promise<void>) => {
    nextPut.before = hook
  }
  /** Runs `hook` once, right after the next R2 put lands. */
  const afterNextPut = (hook: () => Promise<void>) => {
    nextPut.after = hook
  }
  /** GET on the content Worker, over this world's bucket. */
  const fetchContent = (url: string) => content.fetch(new Request(url), env)
  return { objects, call, beforeNextPut, afterNextPut, fetchContent }
}

const html = (n: number) => `<!doctype html><h1>version ${n}</h1>`
const sha256 = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("")

const notFound = (id: string) => ({ status: 404, body: { _tag: "ArtifactNotFound", id } })

describe("public api over the model", () => {
  it("create answers 201 with version 1, stores the bytes and signs a link the content Worker serves uncached", async () => {
    const { call, objects, fetchContent } = world()
    const created = await call("POST", "/artifacts", {
      as: "sam",
      body: { title: "Notes", kind: "html", content: html(1), source: "test" },
    })
    expect(created.status).toBe(201)
    const { artifact, versions, content } = created.body
    expect(artifact).toMatchObject({ ownerId: "sam", title: "Notes", visibility: "private", latestVersion: 1 })
    expect(versions.map((v: { version: number; source: string }) => [v.version, v.source])).toEqual([[1, "test"]])
    const digest = await sha256(html(1))
    expect(versions[0].sha256).toBe(digest)
    expect([...objects.keys()]).toEqual([`artifacts/${artifact.id}/${digest}`])
    const claims = await ContentUrl.verify(SIGNING_KEY, content.url, Math.floor(Date.now() / 1000))
    expect(claims).toMatchObject({ artifactId: artifact.id, version: 1, kind: "html", sha256: digest })
    expect(content.url.startsWith(`${CONTENT_URL}/a/${artifact.id}/1?`)).toBe(true)
    const served = await fetchContent(content.url)
    expect(served.status).toBe(200)
    expect(served.headers.get("cache-control")).toBe("private, no-store")
    expect(await served.text()).toBe(html(1))
  })

  it("publish numbers versions from the artifact: concurrent publishes are contiguous, history is newest first", async () => {
    const { call } = world()
    const { id } = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body.artifact
    const v2 = await call("POST", `/artifacts/${id}/versions`, { as: "sam", body: { content: html(2), title: "B" } })
    expect(v2.status).toBe(201)
    expect(v2.body.artifact).toMatchObject({ title: "B", latestVersion: 2 })
    expect(v2.body.content.version).toBe(2)
    const concurrent = await Promise.all(
      [3, 4, 5, 6, 7].map((n) => call("POST", `/artifacts/${id}/versions`, { as: "sam", body: { content: html(n) } })),
    )
    expect(concurrent.map((r) => r.status)).toEqual([201, 201, 201, 201, 201])
    expect(concurrent.map((r) => r.body.content.version).toSorted((a, b) => a - b)).toEqual([3, 4, 5, 6, 7])
    const view = await call("GET", `/artifacts/${id}`, { as: "sam" })
    expect(view.body.versions.map((v: { version: number }) => v.version)).toEqual([7, 6, 5, 4, 3, 2, 1])
    const second = await call("GET", `/artifacts/${id}?version=2`, { as: "sam" })
    expect(second.body.content.version).toBe(2)
    expect(await call("GET", `/artifacts/${id}?version=8`, { as: "sam" })).toEqual({
      status: 404,
      body: { _tag: "VersionNotFound", id, version: 8 },
    })
  })

  it("another user gets the 404 a missing artifact gets, on every call, and changes nothing", async () => {
    const { call } = world()
    const { id } = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body.artifact
    expect(await call("GET", `/artifacts/${id}`, { as: "alex" })).toEqual(notFound(id))
    expect(await call("POST", `/artifacts/${id}/versions`, { as: "alex", body: { content: html(2) } })).toEqual(
      notFound(id),
    )
    expect(await call("PATCH", `/artifacts/${id}`, { as: "alex", body: { visibility: "link" } })).toEqual(notFound(id))
    expect(await call("DELETE", `/artifacts/${id}`, { as: "alex" })).toEqual(notFound(id))
    expect(await call("GET", `/share/${id}`)).toEqual(notFound(id))
    expect(await call("GET", "/artifacts/aaaaaaaaaaaaaaaa", { as: "sam" })).toEqual(notFound("aaaaaaaaaaaaaaaa"))
    const view = await call("GET", `/artifacts/${id}`, { as: "sam" })
    expect(view.body.artifact).toMatchObject({ latestVersion: 1, visibility: "private" })
  })

  it("share by link: readable without auth while shared, with no owner and no history", async () => {
    const { call } = world()
    const { id } = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body.artifact
    const updated = await call("PATCH", `/artifacts/${id}`, { as: "sam", body: { visibility: "link" } })
    expect(updated.status).toBe(200)
    expect(updated.body.artifact.visibility).toBe("link")
    const shared = await call("GET", `/share/${id}`)
    expect(shared.status).toBe(200)
    expect(shared.body).toMatchObject({ id, title: "A", kind: "html", latestVersion: 1 })
    expect(shared.body).not.toHaveProperty("ownerId")
    expect(shared.body).not.toHaveProperty("versions")
    const claims = await ContentUrl.verify(SIGNING_KEY, shared.body.content.url, Math.floor(Date.now() / 1000))
    expect(claims).toMatchObject({ artifactId: id, version: 1 })
    await call("PATCH", `/artifacts/${id}`, { as: "sam", body: { visibility: "private" } })
    expect(await call("GET", `/share/${id}`)).toEqual(notFound(id))
  })

  it("a link revoked while the share page reads it is 404, not 500", async () => {
    const { call } = world({ sharedArtifact: SharedArtifactRevokedMidRead })
    const { id } = (
      await call("POST", "/artifacts", {
        as: "sam",
        body: { title: "A", kind: "html", content: html(1), visibility: "link" },
      })
    ).body.artifact
    expect(await call("GET", `/share/${id}`)).toEqual(notFound(id))
  })

  it("the list holds the caller's own artifacts, newest first, and follows every write", async () => {
    const { call } = world()
    const create = async (as: string, title: string) =>
      (await call("POST", "/artifacts", { as, body: { title, kind: "markdown", content: `# ${title}` } })).body.artifact
    const first = await create("sam", "First")
    await create("alex", "Alex's")
    const second = await create("sam", "Second")
    const titles = async (as: string) =>
      (await call("GET", "/artifacts", { as })).body.map((a: { id: string; title: string }) => [a.id, a.title])
    expect(await titles("sam")).toEqual([
      [second.id, "Second"],
      [first.id, "First"],
    ])
    await call("PATCH", `/artifacts/${first.id}`, { as: "sam", body: { title: "First, renamed", visibility: "link" } })
    const list = (await call("GET", "/artifacts", { as: "sam" })).body
    expect(list[0]).toMatchObject({ id: first.id, title: "First, renamed", visibility: "link", ownerId: "sam" })
    expect((await titles("alex")).map(([, title]: [string, string]) => title)).toEqual(["Alex's"])
    expect(await call("DELETE", `/artifacts/${first.id}`, { as: "sam" })).toEqual({ status: 204, body: undefined })
    expect(await titles("sam")).toEqual([[second.id, "Second"]])
  })

  it("an artifact still being created is not listed", async () => {
    const { call } = world({ library: LibraryMidCreate })
    const { id } = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body.artifact
    const list = await call("GET", "/artifacts", { as: "sam" })
    expect(list.status).toBe(200)
    expect(list.body.map((a: { id: string }) => a.id)).toEqual([id])
  })

  it("remove answers 204 once the bytes, the view and the list row are gone", async () => {
    const { call, objects } = world()
    const { id } = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body.artifact
    await call("POST", `/artifacts/${id}/versions`, { as: "sam", body: { content: html(2) } })
    expect(objects.size).toBe(2)
    expect((await call("DELETE", `/artifacts/${id}`, { as: "sam" })).status).toBe(204)
    expect([...objects.keys()]).toEqual([ContentUrl.tombstoneKey(id)])
    expect(await call("GET", `/artifacts/${id}`, { as: "sam" })).toEqual(notFound(id))
    expect(await call("DELETE", `/artifacts/${id}`, { as: "sam" })).toEqual(notFound(id))
  })

  it("a publish that loses to a delete leaves no version bytes behind", async () => {
    const { call, objects, beforeNextPut } = world()
    const { id } = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body.artifact
    // The publish has passed the owner check; the delete and its sweep finish before its bytes land.
    let removed: unknown
    beforeNextPut(async () => {
      removed = await call("DELETE", `/artifacts/${id}`, { as: "sam" })
    })
    const published = await call("POST", `/artifacts/${id}/versions`, { as: "sam", body: { content: html(2) } })
    expect(removed).toEqual({ status: 204, body: undefined })
    expect(published).toEqual(notFound(id))
    expect([...objects.keys()]).toEqual([ContentUrl.tombstoneKey(id)])
  })

  it("a deleted artifact's content is 404, even while a losing publish re-puts the bytes of a live version", async () => {
    const { call, beforeNextPut, afterNextPut, fetchContent } = world()
    const created = (
      await call("POST", "/artifacts", { as: "sam", body: { title: "A", kind: "html", content: html(1) } })
    ).body
    const { id } = created.artifact
    expect((await fetchContent(created.content.url)).status).toBe(200)
    // The publish has passed the owner check; the delete and its sweep finish, then the same bytes land again.
    let served: Response | undefined
    beforeNextPut(async () => {
      expect((await call("DELETE", `/artifacts/${id}`, { as: "sam" })).status).toBe(204)
      afterNextPut(async () => {
        served = await fetchContent(created.content.url)
      })
    })
    expect(await call("POST", `/artifacts/${id}/versions`, { as: "sam", body: { content: html(1) } })).toEqual(
      notFound(id),
    )
    expect(served?.status).toBe(404)
    expect((await fetchContent(created.content.url)).status).toBe(404)
  })

  it("content over 5 MiB of UTF-8 is 413 before anything is stored; over the length cap it is 400", async () => {
    const { call, objects } = world()
    const big = await call("POST", "/artifacts", {
      as: "sam",
      body: { title: "big", kind: "html", content: "é".repeat(3 * 1024 * 1024) },
    })
    expect(big).toEqual({
      status: 413,
      body: { _tag: "ContentTooLarge", maxBytes: 5 * 1024 * 1024, actualBytes: 6 * 1024 * 1024 },
    })
    const long = await call("POST", "/artifacts", {
      as: "sam",
      body: { title: "long", kind: "html", content: "a".repeat(6 * 1024 * 1024) },
    })
    expect(long.status).toBe(400)
    expect(objects.size).toBe(0)
  })

  it("without a bearer the artifact endpoints are 401", async () => {
    const { call } = world()
    expect((await call("GET", "/artifacts")).status).toBe(401)
    expect((await call("POST", "/artifacts", { body: { title: "A", kind: "html", content: html(1) } })).status).toBe(
      401,
    )
  })
})
