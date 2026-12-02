import * as Domain from "@alchemy.run/domain"
import { DateTime, Effect, Schema } from "effect"
import { Artifact } from "./Artifact.aggregate.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"
import { Kind, Sha256, Title, Version, Visibility } from "./Content.ts"

/** A version as a link holder may resolve it: no size, no source. */
export class VersionShared extends Domain.Event("VersionShared", { version: Version, sha256: Sha256 }) {}

const millis = DateTime.toEpochMillis

/**
 * What anyone holding the link sees: no owner. A view of its own, because a view is the security
 * boundary: nothing here can leak a field the owner's view holds.
 */
export class SharedArtifact extends Domain.View(
  "SharedArtifact",
  {
    from: [Artifact],
    key: Artifact,
    rejects: [ArtifactNotFound],
    state: Schema.NullOr(
      Schema.Struct({
        title: Title,
        kind: Kind,
        visibility: Visibility,
        latestVersion: Schema.Int,
        updatedAt: Schema.Int,
      }),
    ),
    initial: null,
    evolve: {
      ArtifactCreated: (_, { title, kind, visibility }, { at }) => ({
        title,
        kind,
        visibility,
        latestVersion: 0,
        updatedAt: millis(at),
      }),
      VersionPublished: (v, e, { at }) => v && { ...v, latestVersion: e.version, updatedAt: millis(at) },
      ArtifactRenamed: (v, e, { at }) => v && { ...v, title: e.title, updatedAt: millis(at) },
      VisibilityChanged: (v, e, { at }) => v && { ...v, visibility: e.visibility, updatedAt: millis(at) },
      ArtifactDeleted: () => null,
    },
    events: [VersionShared],
    emit: { VersionPublished: (e) => new VersionShared({ version: e.version, sha256: e.sha256 }) },
  },
  { description: "One artifact as a holder of its share link sees it." },
) {}

/** Readable only while the owner shares it by link. */
export const SharedArtifactLive = SharedArtifact.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, shared) {
      if (shared?.visibility !== "link") return yield* new ArtifactNotFound({ id: request.key.id })
    }),
  ),
)
