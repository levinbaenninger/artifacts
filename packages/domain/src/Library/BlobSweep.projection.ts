import * as Domain from "@alchemy.run/domain"
import { Effect } from "effect"
import { Artifact } from "../Artifact/Artifact.aggregate.ts"
import { ArtifactDeleted } from "../Artifact/DeleteArtifact.command.ts"
import { BlobStore } from "./BlobStore.ts"

/** Removes a deleted artifact's bytes from the blob store. Removing twice is harmless. */
export class BlobSweep extends Domain.Projection("BlobSweep", {
  from: [Artifact],
  key: Artifact,
  on: [ArtifactDeleted],
}) {}

export const BlobSweepLive = BlobSweep.toLayer(
  Effect.gen(function* () {
    const blobs = yield* BlobStore
    return Effect.fn(function* (batch) {
      for (const { key } of batch) yield* blobs.removeAll(key.id)
    })
  }),
)
