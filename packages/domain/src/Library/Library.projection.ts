import * as Domain from "@alchemy.run/domain"
import { DateTime, Effect } from "effect"
import { Artifact } from "../Artifact/Artifact.aggregate.ts"
import { VisibilityChanged } from "../Artifact/ChangeVisibility.command.ts"
import { ArtifactCreated } from "../Artifact/CreateArtifact.command.ts"
import { ArtifactDeleted } from "../Artifact/DeleteArtifact.command.ts"
import { VersionPublished } from "../Artifact/PublishVersion.command.ts"
import { ArtifactRenamed } from "../Artifact/RenameArtifact.command.ts"
import { type LibraryChange, LibraryStore } from "./LibraryStore.ts"

/** Every artifact as one row in a table outside the model, so a user's artifacts can be listed. */
export class Library extends Domain.Projection("Library", {
  from: [Artifact],
  key: Artifact,
  on: [ArtifactCreated, VersionPublished, ArtifactRenamed, VisibilityChanged, ArtifactDeleted],
}) {}

export const LibraryLive = Library.toLayer(
  Effect.gen(function* () {
    const store = yield* LibraryStore
    return Effect.fn(function* (batch) {
      yield* store.apply(
        batch.map(({ key: { id }, event, envelope }): LibraryChange => {
          const seq = envelope.seq
          const at = DateTime.toEpochMillis(envelope.at)
          switch (event._tag) {
            case "ArtifactCreated": {
              const { ownerId, title, kind, visibility } = event
              const row = { id, ownerId, title, kind, visibility, latestVersion: 0, createdAt: at, updatedAt: at }
              return { _tag: "Put", seq, row }
            }
            case "VersionPublished":
              return { _tag: "Patch", seq, id, at, set: { latestVersion: event.version } }
            case "ArtifactRenamed":
              return { _tag: "Patch", seq, id, at, set: { title: event.title } }
            case "VisibilityChanged":
              return { _tag: "Patch", seq, id, at, set: { visibility: event.visibility } }
            case "ArtifactDeleted":
              return { _tag: "Remove", seq, id }
          }
        }),
      )
    })
  }),
)
