import * as Http from "@artifacts/domain"
import { ShareApi } from "@artifacts/domain/ShareApi.api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { contentLink } from "../Blobs.ts"
import { RuntimeEnv } from "../RuntimeEnv.ts"
import { refused } from "./refused.ts"

export const ShareLive = HttpApiBuilder.group(
  Http.Api,
  "share",
  Effect.fn(function* (handlers) {
    const env = yield* RuntimeEnv
    return handlers.handle(
      "get",
      Effect.fn(function* ({ params: { id }, query }) {
        const anyone = yield* ShareApi.clientInProcess
        const shared = yield* anyone.SharedArtifact.get(id).pipe(refused(id))
        // Version 0: the view has applied `ArtifactCreated` but not yet `VersionPublished`.
        if (shared === null || shared.latestVersion === 0) return yield* new Http.ArtifactNotFound({ id })
        const version = query.version ?? Http.Version.make(shared.latestVersion)
        // Each read is judged on its own, so the owner can revoke the link between the two.
        const page = yield* anyone.SharedArtifact.list(id, { where: { version }, take: 1 }).pipe(refused(id))
        const found = page.entries[0]?.event
        if (found === undefined) return yield* new Http.VersionNotFound({ id, version })
        const { title, kind, updatedAt } = shared
        return new Http.ShareView({
          id,
          title,
          kind,
          latestVersion: Http.Version.make(shared.latestVersion),
          updatedAt,
          content: yield* contentLink(env(), { artifactId: id, version, kind, sha256: found.sha256 }),
        })
      }, Effect.scoped),
    )
  }),
)
