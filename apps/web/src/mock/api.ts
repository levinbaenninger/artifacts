import * as D from "@artifacts/domain"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { type MockState, type StoredArtifact, save } from "./store.ts"

// Not a real digest: the mock only needs 64 stable hex characters.
const fakeSha = (content: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < content.length; i++) h = Math.imul(h ^ content.charCodeAt(i), 0x01000193)
  return D.Sha256.make((h >>> 0).toString(16).padStart(8, "0").repeat(8))
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const renderMarkdown = (md: string) =>
  `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.6 system-ui,sans-serif;max-width:720px;margin:32px auto;padding:0 24px}</style>` +
  md
    .split(/\n{2,}/)
    .map((block) =>
      block.startsWith("# ")
        ? `<h1>${escape(block.slice(2))}</h1>`
        : block.startsWith("- ")
          ? `<ul>${block
              .split("\n")
              .map((l) => `<li>${escape(l.slice(2))}</li>`)
              .join("")}</ul>`
          : `<p>${escape(block)}</p>`,
    )
    .join("")

const contentLink = (a: StoredArtifact, version: number, ttlSeconds: number) => {
  const stored = a.versions.find((v) => v.version === version)!
  const expiresAt = Date.now() + ttlSeconds * 1000
  // Like the content Worker, refuse an expired link: a data: URL can't, so a script stands in for the 403.
  const guard = `<script>if(Date.now()>${expiresAt}){window.stop();document.documentElement.innerHTML="<body><h1>403 link expired</h1></body>"}</script>`
  const html = guard + (a.kind === "html" ? stored.content : renderMarkdown(stored.content))
  return new D.ContentLink({
    version: D.Version.make(version),
    url: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
    expiresAt,
  })
}

const toArtifact = (a: StoredArtifact) =>
  new D.Artifact({
    id: D.ArtifactId.make(a.id),
    ownerId: D.UserId.make("mock-user"),
    title: a.title,
    kind: a.kind,
    visibility: a.visibility,
    latestVersion: D.Version.make(a.versions.length),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  })

const toView = (a: StoredArtifact, ttlSeconds: number, version = a.versions.length) =>
  new D.ArtifactView({
    artifact: toArtifact(a),
    versions: a.versions
      .map(
        (v) =>
          new D.ArtifactVersion({
            version: D.Version.make(v.version),
            sha256: fakeSha(v.content),
            sizeBytes: new TextEncoder().encode(v.content).length,
            source: v.source,
            createdAt: v.createdAt,
          }),
      )
      .reverse(),
    content: contentLink(a, version, ttlSeconds),
  })

const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("")

/** The frozen contract served in the browser over `state`, as a fetch-shaped handler. */
export const makeApiHandler = (state: MockState) => {
  const ttl = () => state.ttlSeconds ?? D.ContentUrl.TTL_SECONDS
  const find = (id: D.ArtifactId): Effect.Effect<StoredArtifact, D.ArtifactNotFound> => {
    const a = state.artifacts.find((x) => x.id === id)
    return a === undefined ? Effect.fail(new D.ArtifactNotFound({ id })) : Effect.succeed(a)
  }
  const atVersion = (
    a: StoredArtifact,
    version: D.Version | undefined,
  ): Effect.Effect<D.Version | undefined, D.VersionNotFound> =>
    version === undefined || version <= a.versions.length
      ? Effect.succeed(version)
      : Effect.fail(new D.VersionNotFound({ id: D.ArtifactId.make(a.id), version }))
  const mutate = <A>(f: () => A) =>
    Effect.sync(() => {
      const result = f()
      save(state)
      return result
    })

  const currentSession = Effect.suspend(() =>
    state.session === null
      ? Effect.fail(new D.Unauthorized({ message: "Not signed in" }))
      : Effect.succeed(state.session),
  )
  const Auth = Layer.succeed(
    D.Authentication,
    D.Authentication.of({
      bearer: (httpEffect) =>
        Effect.flatMap(currentSession, (session) =>
          Effect.provideService(httpEffect, D.CurrentUser, {
            id: D.UserId.make("mock-user"),
            email: session.email,
            name: session.name,
            via: "session",
          }),
        ),
    }),
  )
  const Account = HttpApiBuilder.group(D.Api, "account", (h) =>
    h.handle("me", () => Effect.map(D.CurrentUser, (u) => new D.Me(u))),
  )
  const Artifacts = HttpApiBuilder.group(D.Api, "artifacts", (h) =>
    h.handleAll({
      list: () => Effect.sync(() => [...state.artifacts].sort((a, b) => b.updatedAt - a.updatedAt).map(toArtifact)),
      create: ({ payload }) =>
        mutate(() => {
          const now = Date.now()
          const a: StoredArtifact = {
            id: newId(),
            title: payload.title,
            kind: payload.kind,
            visibility: payload.visibility ?? "private",
            createdAt: now,
            updatedAt: now,
            versions: [{ version: 1, content: payload.content, source: payload.source ?? null, createdAt: now }],
          }
          state.artifacts.push(a)
          return toView(a, ttl())
        }),
      get: ({ params, query }) =>
        find(params.id).pipe(
          Effect.flatMap((a) => Effect.map(atVersion(a, query.version), (v) => toView(a, ttl(), v))),
        ),
      publishVersion: ({ params, payload }) =>
        find(params.id).pipe(
          Effect.flatMap((a) =>
            mutate(() => {
              const now = Date.now()
              a.versions.push({
                version: a.versions.length + 1,
                content: payload.content,
                source: payload.source ?? null,
                createdAt: now,
              })
              a.updatedAt = now
              if (payload.title !== undefined) a.title = payload.title
              return toView(a, ttl())
            }),
          ),
        ),
      update: ({ params, payload }) =>
        find(params.id).pipe(
          Effect.flatMap((a) =>
            mutate(() => {
              if (payload.title !== undefined) a.title = payload.title
              if (payload.visibility !== undefined) a.visibility = payload.visibility
              a.updatedAt = Date.now()
              return toView(a, ttl())
            }),
          ),
        ),
      remove: ({ params }) =>
        find(params.id).pipe(
          Effect.flatMap((a) => mutate(() => void state.artifacts.splice(state.artifacts.indexOf(a), 1))),
        ),
    }),
  )
  const Share = HttpApiBuilder.group(D.Api, "share", (h) =>
    h.handle("get", ({ params, query }) =>
      find(params.id).pipe(
        Effect.filterOrFail(
          (a) => a.visibility === "link",
          () => new D.ArtifactNotFound({ id: params.id }),
        ),
        Effect.flatMap((a) =>
          Effect.map(atVersion(a, query.version), (version) => {
            const view = toView(a, ttl(), version)
            return new D.ShareView({
              id: view.artifact.id,
              title: view.artifact.title,
              kind: view.artifact.kind,
              latestVersion: view.artifact.latestVersion,
              updatedAt: view.artifact.updatedAt,
              content: view.content,
            })
          }),
        ),
      ),
    ),
  )
  const Meta = HttpApiBuilder.group(D.Api, "meta", (h) =>
    h.handle("config", () =>
      Effect.sync(() => new D.AppConfig({ authMethods: [state.authMethod], signUpOpen: state.signUpOpen })),
    ),
  )
  return HttpRouter.toWebHandler(
    HttpApiBuilder.layer(D.Api).pipe(
      Layer.provide([Account, Artifacts, Share, Meta]),
      Layer.provide(Auth),
      Layer.provide(HttpServer.layerServices),
    ),
  ).handler
}
