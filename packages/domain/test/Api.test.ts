import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { afterAll, describe, expect, it } from "vite-plus/test"
import * as D from "../src/Api.ts"

// The frozen contract served in-process with stub handlers: proves routing, decoding and status codes.
const id = D.ArtifactId.make("abcdefgh12345678")
const user = { id: D.UserId.make("u1"), email: "a@example.com", name: "A", via: "apiKey" as const }
const artifact = new D.Artifact({
  id,
  ownerId: user.id,
  title: "T",
  kind: "html",
  visibility: "private",
  latestVersion: D.Version.make(2),
  createdAt: 1,
  updatedAt: 2,
})
const view = (v: D.Version) =>
  new D.ArtifactView({
    artifact,
    versions: [
      new D.ArtifactVersion({
        version: v,
        sha256: D.Sha256.make("a".repeat(64)),
        sizeBytes: 3,
        source: null,
        createdAt: 1,
      }),
    ],
    content: new D.ContentLink({ version: v, url: "http://content/x", expiresAt: 9 }),
  })

const Auth = Layer.succeed(
  D.Authentication,
  D.Authentication.of({ bearer: (httpEffect) => Effect.provideService(httpEffect, D.CurrentUser, user) }),
)
const Account = HttpApiBuilder.group(D.Api, "account", (h) =>
  h.handle("me", () => Effect.map(D.CurrentUser, (u) => new D.Me(u))),
)
const Artifacts = HttpApiBuilder.group(D.Api, "artifacts", (h) =>
  h.handleAll({
    list: () => Effect.succeed([artifact]),
    create: () => Effect.succeed(view(D.Version.make(1))),
    get: ({ params, query }) =>
      params.id === id
        ? Effect.succeed(view(query.version ?? artifact.latestVersion))
        : Effect.fail(new D.ArtifactNotFound({ id: params.id })),
    publishVersion: ({ payload }) =>
      payload.content === "big"
        ? Effect.fail(new D.ContentTooLarge({ maxBytes: 1, actualBytes: 3 }))
        : Effect.succeed(view(D.Version.make(3))),
    update: () => Effect.succeed(view(D.Version.make(2))),
    remove: () => Effect.void,
  }),
)
const Share = HttpApiBuilder.group(D.Api, "share", (h) =>
  h.handle("get", ({ params }) => Effect.fail(new D.ArtifactNotFound({ id: params.id }))),
)
const Meta = HttpApiBuilder.group(D.Api, "meta", (h) =>
  h.handle("config", () => Effect.succeed(new D.AppConfig({ authMethods: ["password"], signUpOpen: true }))),
)
const App = HttpApiBuilder.layer(D.Api).pipe(
  Layer.provide([Account, Artifacts, Share, Meta]),
  Layer.provide(Auth),
  Layer.provide(HttpServer.layerServices),
)
const { handler, dispose } = HttpRouter.toWebHandler(App)
afterAll(() => dispose())

const call = async (method: string, path: string, body?: unknown) => {
  const init: RequestInit =
    body === undefined
      ? { method }
      : { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } }
  const res = await handler(new Request(`http://x${path}`, init))
  const text = await res.text()
  return { status: res.status, tag: text.startsWith("{") ? (JSON.parse(text) as { _tag?: string })._tag : undefined }
}

// [method, path, body, status, error _tag]: the S10 table from the runtime spike, plus non-finite versions.
const table: ReadonlyArray<readonly [string, string, unknown, number, string | undefined]> = [
  ["GET", "/api/me", undefined, 200, undefined],
  ["GET", "/api/artifacts", undefined, 200, undefined],
  ["POST", "/api/artifacts", { title: "T", kind: "html", content: "<p>" }, 201, undefined],
  ["POST", "/api/artifacts", { title: "", kind: "pdf", content: "" }, 400, undefined],
  ["GET", `/api/artifacts/${id}?version=1`, undefined, 200, undefined],
  ["GET", `/api/artifacts/${id}?version=0`, undefined, 400, undefined],
  ["GET", `/api/artifacts/${id}?version=Infinity`, undefined, 400, undefined],
  ["GET", `/api/artifacts/${id}?version=NaN`, undefined, 400, undefined],
  ["GET", `/api/artifacts/${id}?version=1.5`, undefined, 400, undefined],
  ["GET", "/api/artifacts/NOT-AN-ID", undefined, 400, undefined],
  ["GET", "/api/artifacts/zzzzzzzzzzzzzzzz", undefined, 404, "ArtifactNotFound"],
  ["POST", `/api/artifacts/${id}/versions`, { content: "big" }, 413, "ContentTooLarge"],
  ["PATCH", `/api/artifacts/${id}`, { visibility: "link" }, 200, undefined],
  ["DELETE", `/api/artifacts/${id}`, undefined, 204, undefined],
  ["GET", `/api/share/${id}`, undefined, 404, "ArtifactNotFound"],
  ["GET", "/api/config", undefined, 200, undefined],
]

describe("Api contract", () => {
  it.each(table)("%s %s", async (method, path, body, status, tag) => {
    expect(await call(method, path, body)).toEqual({ status, tag })
  })
})
