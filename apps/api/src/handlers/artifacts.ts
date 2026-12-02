import * as Http from "@artifacts/domain"
import type { ArtifactHead } from "@artifacts/domain/Artifact/ArtifactDetail.view"
import { BlobSweep } from "@artifacts/domain/Library/BlobSweep.projection"
import { Library } from "@artifacts/domain/Library/Library.projection"
import { OwnerApi } from "@artifacts/domain/OwnerApi.api"
import { ShareApi } from "@artifacts/domain/ShareApi.api"
import { DateTime, Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Blobs, contentLink, encode, newArtifactId } from "../Blobs.ts"
import { RuntimeEnv } from "../RuntimeEnv.ts"
import { actingAs } from "../Session.ts"
import { refused } from "./refused.ts"

type Owner = Effect.Success<typeof OwnerApi.clientInProcess>
type Receipt = { readonly stream: string; readonly version: number }
type HistoryPage = Effect.Success<ReturnType<Owner["ArtifactDetail"]["list"]>>

/** The model for the user the HttpApi authenticated, for one request (inside `Effect.scoped`). */
const owner = Effect.flatMap(Http.CurrentUser, (user) =>
  OwnerApi.clientInProcess.pipe(Effect.provide(actingAs(user.id))),
)

export const ArtifactsLive = HttpApiBuilder.group(
  Http.Api,
  "artifacts",
  Effect.fn(function* (handlers) {
    const env = yield* RuntimeEnv
    const blobs = yield* Blobs

    /**
     * The head, or 404; it authorizes a write before a byte is stored. The view applies `ArtifactCreated` and
     * `VersionPublished` one at a time, and the contract has no version 0, so a head in between is not found yet.
     */
    const headOf = (domain: Owner, id: Http.ArtifactId, atLeast?: Receipt) =>
      domain.ArtifactDetail.get(id, atLeast ? { atLeast } : {}).pipe(
        refused(id),
        Effect.filterOrFail(
          (head): head is ArtifactHead => head !== null && head.latestVersion > 0,
          () => new Http.ArtifactNotFound({ id }),
        ),
      )

    /** Every version, newest first, from the view's own log of `VersionPublished`. */
    const versionsOf = Effect.fn("versionsOf")(function* (domain: Owner, id: Http.ArtifactId) {
      const versions: Array<Http.ArtifactVersion> = []
      let after: number | null = null
      do {
        const page: HistoryPage = yield* domain.ArtifactDetail.list(id, {
          where: { _tag: "VersionPublished" },
          order: "desc",
          take: 200,
          ...(after === null ? {} : { after }),
        }).pipe(refused(id))
        for (const { event, envelope } of page.entries) {
          if (event._tag !== "VersionPublished") continue
          const { version, sha256, sizeBytes, source } = event
          versions.push(
            new Http.ArtifactVersion({
              version,
              sha256,
              sizeBytes,
              source,
              createdAt: DateTime.toEpochMillis(envelope.at),
            }),
          )
        }
        after = page.cursor
      } while (after !== null)
      return versions
    })

    /** What the owner sees: the head, the history, and a signed link to `version` (default: the latest). */
    const ownerView = Effect.fn("ownerView")(function* (
      domain: Owner,
      id: Http.ArtifactId,
      options: { readonly version?: Http.Version | undefined; readonly atLeast?: Receipt } = {},
    ) {
      const head = yield* headOf(domain, id, options.atLeast)
      const versions = yield* versionsOf(domain, id)
      const version = options.version ?? Http.Version.make(head.latestVersion)
      const picked = versions.find((v) => v.version === version)
      if (picked === undefined) return yield* new Http.VersionNotFound({ id, version })
      const artifact = new Http.Artifact({ id, ...head, latestVersion: Http.Version.make(head.latestVersion) })
      const content = yield* contentLink(env(), { artifactId: id, version, kind: head.kind, sha256: picked.sha256 })
      return new Http.ArtifactView({ artifact, versions, content })
    })

    return handlers.handleAll({
      list: Effect.fn(function* () {
        const domain = yield* owner
        const page = yield* domain.MyArtifacts({}, { take: 200 }).pipe(Effect.orDie)
        // Like a head, a row between `ArtifactCreated` and `VersionPublished` is at version 0: not listed yet.
        return page.entries
          .filter((row) => row.latestVersion > 0)
          .map((row) => new Http.Artifact({ ...row, latestVersion: Http.Version.make(row.latestVersion) }))
      }, Effect.scoped),
      create: Effect.fn(function* ({ payload }) {
        const bytes = yield* encode(payload.content)
        const domain = yield* owner
        const id = newArtifactId()
        const blob = yield* blobs.put(id, payload.kind, bytes)
        const receipt = yield* domain
          .CreateArtifact(id, {
            ...blob,
            title: payload.title,
            kind: payload.kind,
            visibility: payload.visibility ?? "private",
            source: payload.source ?? null,
          })
          .pipe(Effect.orDie)
        // The list holds it before we answer.
        yield* Library.caughtUp(receipt).pipe(Effect.orDie)
        return yield* ownerView(domain, id, { atLeast: receipt }).pipe(Effect.orDie)
      }, Effect.scoped),
      get: Effect.fn(function* ({ params, query }) {
        return yield* ownerView(yield* owner, params.id, { version: query.version })
      }, Effect.scoped),
      publishVersion: Effect.fn(function* ({ params: { id }, payload }) {
        const bytes = yield* encode(payload.content)
        const domain = yield* owner
        // Only the owner may write under this artifact's prefix.
        const head = yield* headOf(domain, id)
        const blob = yield* blobs.put(id, head.kind, bytes)
        // The owner check passed, so a refusal now means a delete won the race, and its sweep may already have run.
        const receipt = yield* domain
          .PublishVersion(id, { ...blob, source: payload.source ?? null, title: payload.title ?? null })
          .pipe(
            refused(id),
            Effect.tapErrorTag("ArtifactNotFound", () => blobs.remove(id, blob.sha256)),
          )
        yield* Library.caughtUp(receipt).pipe(Effect.orDie)
        return yield* ownerView(domain, id, { version: receipt.reply.version, atLeast: receipt }).pipe(
          Effect.catchTag("VersionNotFound", Effect.die),
        )
      }, Effect.scoped),
      update: Effect.fn(function* ({ params: { id }, payload }) {
        const domain = yield* owner
        let last: Receipt | undefined
        if (payload.title !== undefined) {
          last = yield* domain.RenameArtifact(id, { title: payload.title }).pipe(refused(id))
        }
        if (payload.visibility !== undefined) {
          last = yield* domain.ChangeVisibility(id, { visibility: payload.visibility }).pipe(refused(id))
          // A revoked link stops serving before we answer. Not found is the expected answer once it is private.
          const anyone = yield* ShareApi.clientInProcess
          yield* anyone.SharedArtifact.get(id, { atLeast: last }).pipe(
            Effect.catchTag("ArtifactNotFound", () => Effect.void),
            Effect.orDie,
          )
        }
        if (last !== undefined) yield* Library.caughtUp(last).pipe(Effect.orDie)
        return yield* ownerView(domain, id, last ? { atLeast: last } : {}).pipe(
          Effect.catchTag("VersionNotFound", Effect.die),
        )
      }, Effect.scoped),
      remove: Effect.fn(function* ({ params: { id } }) {
        const domain = yield* owner
        const receipt = yield* domain.DeleteArtifact(id).pipe(refused(id))
        // 204 means gone everywhere: the bytes, the list row and the owner's view.
        yield* BlobSweep.caughtUp(receipt).pipe(Effect.orDie)
        yield* Library.caughtUp(receipt).pipe(Effect.orDie)
        yield* domain.ArtifactDetail.get(id, { atLeast: receipt }).pipe(Effect.ignore)
      }, Effect.scoped),
    })
  }),
)
