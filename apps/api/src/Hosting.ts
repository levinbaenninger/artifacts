import { Artifacts, ArtifactsHandlers } from "@artifacts/domain/Artifacts.model"
import { Layer } from "effect"
import { Blobs, R2BlobStore } from "./Blobs.ts"
import { D1LibraryStore } from "./D1LibraryStore.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"
import { SessionLive } from "./Session.ts"

/**
 * The model with its middleware and adapters, on the platform given. The one place a platform is chosen: Cloudflare
 * Durable Objects today (docs/adr/0002-domain-hosting.md).
 */
export const hostArtifacts = <A, E, R>(platform: Layer.Layer<A, E, R>) =>
  SessionLive.pipe(
    Layer.provideMerge(Artifacts.layer(ArtifactsHandlers)),
    Layer.provide(Layer.mergeAll(D1LibraryStore, R2BlobStore)),
    Layer.provideMerge(Blobs.layer.pipe(Layer.provideMerge(RuntimeEnv.layer))),
    Layer.provide(platform),
  )
