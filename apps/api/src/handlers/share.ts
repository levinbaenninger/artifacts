import { Api } from "@artifacts/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Artifacts } from "../Artifacts.ts"

export const ShareLive = HttpApiBuilder.group(
  Api,
  "share",
  Effect.fn(function* (handlers) {
    const artifacts = yield* Artifacts
    return handlers.handle("get", ({ params, query }) => artifacts.shareView(params.id, query.version))
  }),
)
