import * as Domain from "@alchemy.run/domain"
import { Layer } from "effect"
import { Artifact } from "./Artifact/Artifact.aggregate.ts"
import { ArtifactDetail, ArtifactDetailLive } from "./Artifact/ArtifactDetail.view.ts"
import { SharedArtifact, SharedArtifactLive } from "./Artifact/SharedArtifact.view.ts"
import { BlobSweep, BlobSweepLive } from "./Library/BlobSweep.projection.ts"
import { Library, LibraryLive } from "./Library/Library.projection.ts"
import { MyArtifacts, MyArtifactsLive } from "./Library/MyArtifacts.query.ts"

export class Artifacts extends Domain.Model("Artifacts", {
  aggregates: [Artifact],
  views: [ArtifactDetail, SharedArtifact],
  projections: [Library, BlobSweep],
  queries: [MyArtifacts],
}) {}

/** Every implementation the model needs. Requires a LibraryStore and a BlobStore. */
export const ArtifactsHandlers = Layer.mergeAll(
  ArtifactDetailLive,
  SharedArtifactLive,
  LibraryLive,
  BlobSweepLive,
  MyArtifactsLive,
)
