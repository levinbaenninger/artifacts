import type { RuntimeContext } from "alchemy"
import { Context, type Effect } from "effect"
import type { ArtifactId } from "../Artifact/Artifact.id.ts"

/** Where version bytes live. The model only ever asks for all of an artifact's bytes to be removed. */
export class BlobStore extends Context.Service<
  BlobStore,
  { readonly removeAll: (id: ArtifactId) => Effect.Effect<void, never, RuntimeContext> }
>()("Artifacts/BlobStore") {}
