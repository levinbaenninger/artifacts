import { Authentication, CurrentUser, Unauthorized, UserId } from "@artifacts/domain"
import { Effect, Layer } from "effect"
import { HttpServerRequest } from "effect/http"
import { userOf } from "./auth.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

/** The public HttpApi's one bearer scheme: Better Auth decides who the request headers are. [S5] */
export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const env = yield* RuntimeEnv
    return Authentication.of({
      bearer: Effect.fn("Authentication.bearer")(function* (httpEffect) {
        const request = yield* HttpServerRequest.HttpServerRequest
        const user = yield* Effect.promise(() => userOf(env(), new Headers(Object.entries(request.headers))))
        if (typeof user === "string") return yield* new Unauthorized({ message: user })
        return yield* Effect.provideService(
          httpEffect,
          CurrentUser,
          CurrentUser.of({ ...user, id: UserId.make(user.id) }),
        )
      }),
    })
  }),
)
