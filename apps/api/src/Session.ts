import { CurrentActor } from "@artifacts/domain/CurrentActor.context"
import { Session, Unauthorized } from "@artifacts/domain/Session.middleware"
import { UserId } from "@artifacts/domain/User.id"
import { Effect, Layer } from "effect"
import { userOf } from "./auth.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

/** The model's Session middleware for its direct clients: Better Auth says who the headers are. */
export const SessionLive = Layer.effect(
  Session,
  Effect.gen(function* () {
    const env = yield* RuntimeEnv
    return Effect.fn("Session")(function* (effect, { headers }) {
      const user = yield* Effect.promise(() => userOf(env(), new Headers(Object.entries(headers))))
      if (typeof user === "string") return yield* new Unauthorized()
      return yield* Effect.provideService(effect, CurrentActor, { userId: UserId.make(user.id) })
    })
  }),
)

/** For a caller the public HttpApi already authenticated: trust it, for one in-process client. */
export const actingAs = (userId: UserId) =>
  Layer.succeed(Session, (effect) => Effect.provideService(effect, CurrentActor, { userId }))
