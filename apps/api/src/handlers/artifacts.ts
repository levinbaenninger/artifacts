import { Api, CurrentUser } from "@artifacts/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Artifacts } from "../Artifacts.ts"
import { Publisher } from "../Publisher.ts"

export const ArtifactsLive = HttpApiBuilder.group(
  Api,
  "artifacts",
  Effect.fn(function* (handlers) {
    const artifacts = yield* Artifacts
    const publisher = yield* Publisher
    return handlers.handleAll({
      list: () => Effect.flatMap(CurrentUser, (user) => artifacts.list(user.id)),
      create: Effect.fn(function* ({ payload }) {
        const user = yield* CurrentUser
        const id = yield* publisher.create(user.id, payload)
        return yield* artifacts.ownerView(user.id, id).pipe(Effect.orDie)
      }),
      get: Effect.fn(function* ({ params, query }) {
        const user = yield* CurrentUser
        return yield* artifacts.ownerView(user.id, params.id, query.version)
      }),
      publishVersion: Effect.fn(function* ({ params, payload }) {
        const user = yield* CurrentUser
        const version = yield* publisher.publishVersion(user.id, params.id, payload)
        return yield* artifacts
          .ownerView(user.id, params.id, version)
          .pipe(Effect.catchTag("VersionNotFound", Effect.die))
      }),
      update: Effect.fn(function* ({ params, payload }) {
        const user = yield* CurrentUser
        yield* publisher.update(user.id, params.id, payload)
        return yield* artifacts.ownerView(user.id, params.id).pipe(Effect.catchTag("VersionNotFound", Effect.die))
      }),
      remove: Effect.fn(function* ({ params }) {
        const user = yield* CurrentUser
        yield* publisher.remove(user.id, params.id)
      }),
    })
  }),
)
