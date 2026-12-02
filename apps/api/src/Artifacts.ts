import {
  Artifact,
  ArtifactNotFound,
  ArtifactVersion,
  ArtifactView,
  ContentLink,
  ContentUrl,
  Policy,
  ShareView,
  VersionNotFound,
} from "@artifacts/domain"
import type { ArtifactId, UserId, Version } from "@artifacts/domain"
import { desc, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { Db } from "./db/Db.ts"
import { artifact, artifactVersion } from "./db/schema.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const decodeArtifact = Schema.decodeUnknownEffect(Artifact)
const decodeArtifacts = Schema.decodeUnknownEffect(Schema.Array(Artifact))
const decodeVersions = Schema.decodeUnknownEffect(Schema.Array(ArtifactVersion))

/** Reads, with the access policy applied: an artifact the caller may not see is `ArtifactNotFound`. */
export class Artifacts extends Context.Service<
  Artifacts,
  {
    /** The owner's artifacts, newest first, at most 200. */
    list(owner: UserId): Effect.Effect<ReadonlyArray<Artifact>>
    /** The artifact, if `owner` may edit it. */
    owned(owner: UserId, id: ArtifactId): Effect.Effect<Artifact, ArtifactNotFound>
    /** History plus a signed link to `version` (default: latest), if `owner` may edit it. */
    ownerView(
      owner: UserId,
      id: ArtifactId,
      version?: Version,
    ): Effect.Effect<ArtifactView, ArtifactNotFound | VersionNotFound>
    /** What an anonymous holder of the share link sees. */
    shareView(id: ArtifactId, version?: Version): Effect.Effect<ShareView, ArtifactNotFound | VersionNotFound>
  }
>()("artifacts/Artifacts") {
  static readonly layer = Layer.effect(
    Artifacts,
    Effect.gen(function* () {
      const db = yield* Db
      const runtimeEnv = yield* RuntimeEnv

      const visible = Effect.fn("Artifacts.visible")(function* (
        id: ArtifactId,
        viewer: Policy.Viewer,
        may: (a: Artifact, v: Policy.Viewer) => boolean,
      ) {
        const row = yield* db.query.artifact.findFirst({ where: { id } }).pipe(Effect.orDie)
        const found = row === undefined ? undefined : yield* decodeArtifact(row).pipe(Effect.orDie)
        if (found === undefined || !may(found, viewer)) return yield* new ArtifactNotFound({ id })
        return found
      })

      const owned = (owner: UserId, id: ArtifactId) => visible(id, { _tag: "User", id: owner }, Policy.canEdit)

      const versionsOf = (id: ArtifactId) =>
        db
          .select()
          .from(artifactVersion)
          .where(eq(artifactVersion.artifactId, id))
          .orderBy(desc(artifactVersion.version))
          .pipe(Effect.flatMap(decodeVersions), Effect.orDie)

      const link = Effect.fn("Artifacts.link")(function* (a: Artifact, v: ArtifactVersion) {
        const env = runtimeEnv()
        const exp = Math.floor((yield* Clock.currentTimeMillis) / 1000) + ContentUrl.TTL_SECONDS
        const claims = { artifactId: a.id, version: v.version, kind: a.kind, sha256: v.sha256, exp }
        const path = yield* Effect.promise(() => ContentUrl.sign(env.CONTENT_SIGNING_KEY, claims))
        return new ContentLink({ version: v.version, url: new URL(path, env.CONTENT_URL).href, expiresAt: exp * 1000 })
      })

      const pick = (a: Artifact, versions: ReadonlyArray<ArtifactVersion>, version = a.latestVersion) => {
        const found = versions.find((v) => v.version === version)
        return found === undefined ? Effect.fail(new VersionNotFound({ id: a.id, version })) : Effect.succeed(found)
      }

      return Artifacts.of({
        list: (owner) =>
          db
            .select()
            .from(artifact)
            .where(eq(artifact.ownerId, owner))
            .orderBy(desc(artifact.updatedAt))
            .limit(200)
            .pipe(Effect.flatMap(decodeArtifacts), Effect.orDie),
        owned,
        ownerView: Effect.fn("Artifacts.ownerView")(function* (owner, id, version) {
          const a = yield* owned(owner, id)
          const versions = yield* versionsOf(id)
          const content = yield* link(a, yield* pick(a, versions, version))
          return new ArtifactView({ artifact: a, versions, content })
        }),
        shareView: Effect.fn("Artifacts.shareView")(function* (id, version) {
          const a = yield* visible(id, { _tag: "Anonymous" }, Policy.canView)
          const content = yield* link(a, yield* pick(a, yield* versionsOf(id), version))
          const { title, kind, latestVersion, updatedAt } = a
          return new ShareView({ id, title, kind, latestVersion, updatedAt, content })
        }),
      })
    }),
  )
}
