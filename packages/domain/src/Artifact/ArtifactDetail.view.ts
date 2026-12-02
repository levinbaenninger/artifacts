import * as Domain from "@alchemy.run/domain"
import { DateTime, Effect, Schema } from "effect"
import { CurrentActor } from "../CurrentActor.context.ts"
import { Session } from "../Session.middleware.ts"
import { UserId } from "../User.id.ts"
import { Artifact } from "./Artifact.aggregate.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"
import { Kind, Title, Visibility } from "./Content.ts"

export const ArtifactHead = Schema.Struct({
  ownerId: UserId,
  title: Title,
  kind: Kind,
  visibility: Visibility,
  latestVersion: Schema.Int,
  /** Epoch milliseconds, from the commit time of the event. */
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
})
export type ArtifactHead = typeof ArtifactHead.Type

const millis = DateTime.toEpochMillis

/**
 * What the owner sees of one artifact. It emits the artifact's own events, so `list` with
 * `where: { _tag: "VersionPublished" }` pages the version history while the state stays small.
 */
export class ArtifactDetail extends Domain.View(
  "ArtifactDetail",
  {
    from: [Artifact],
    key: Artifact,
    middleware: [Session],
    rejects: [ArtifactNotFound],
    state: Schema.NullOr(ArtifactHead),
    initial: null,
    evolve: {
      ArtifactCreated: (_, { ownerId, title, kind, visibility }, { at }) => ({
        ownerId,
        title,
        kind,
        visibility,
        latestVersion: 0,
        createdAt: millis(at),
        updatedAt: millis(at),
      }),
      VersionPublished: (v, e, { at }) => v && { ...v, latestVersion: e.version, updatedAt: millis(at) },
      ArtifactRenamed: (v, e, { at }) => v && { ...v, title: e.title, updatedAt: millis(at) },
      VisibilityChanged: (v, e, { at }) => v && { ...v, visibility: e.visibility, updatedAt: millis(at) },
      // Deletes the view instance.
      ArtifactDeleted: () => null,
    },
  },
  { description: "One artifact as its owner sees it: title, kind, visibility and latest version." },
) {}

/** Only the owner reads it. Anyone else, and any key with no artifact, gets ArtifactNotFound. */
export const ArtifactDetailLive = ArtifactDetail.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, head) {
      const { userId } = yield* CurrentActor
      if (head?.ownerId !== userId) return yield* new ArtifactNotFound({ id: request.key.id })
    }),
  ),
)
