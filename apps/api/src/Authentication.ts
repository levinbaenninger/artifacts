import { Authentication, CurrentUser, Unauthorized, UserId } from "@artifacts/domain"
import { Effect, Layer, Redacted } from "effect"
import { HttpServerRequest } from "effect/http"
import { getAuth } from "./auth.ts"
import { Db } from "./db/Db.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const requestHeaders = Effect.map(
  HttpServerRequest.HttpServerRequest,
  (request) => new Headers(Object.entries(request.headers)),
)

/** Cookie, session bearer token, or nothing: Better Auth decides. */
const fromSession = Effect.fn("Authentication.fromSession")(function* (env: Cloudflare.Env) {
  const headers = yield* requestHeaders
  const session = yield* Effect.promise(() => getAuth(env).api.getSession({ headers }))
  if (!session) return yield* new Unauthorized({ message: "no session" })
  const { id, email, name } = session.user
  return CurrentUser.of({ id: UserId.make(id), email, name, via: "session" })
})

const fromApiKey = Effect.fn("Authentication.fromApiKey")(function* (env: Cloudflare.Env, key: string) {
  const headers = yield* requestHeaders
  const result = yield* Effect.promise(() => getAuth(env).api.verifyApiKey({ body: { key }, headers }))
  if (!result.valid || !result.key) {
    return yield* new Unauthorized({ message: `invalid api key: ${result.error?.code ?? "unknown"}` })
  }
  const db = yield* Db
  const user = yield* db.query.user.findFirst({ where: { id: result.key.referenceId } }).pipe(Effect.orDie)
  if (!user) return yield* new Unauthorized({ message: "invalid api key: no user" })
  return CurrentUser.of({ id: UserId.make(user.id), email: user.email, name: user.name, via: "apiKey" })
})

/** One bearer scheme: `art_…` is an API key, anything else goes to getSession with the request headers. [S5] */
export const AuthenticationLive = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const db = yield* Db
    const env = yield* RuntimeEnv
    return Authentication.of({
      bearer: Effect.fn("Authentication.bearer")(function* (httpEffect, { credential }) {
        const token = Redacted.value(credential)
        const user = yield* (token.startsWith("art_") ? fromApiKey(env(), token) : fromSession(env())).pipe(
          Effect.provideService(Db, db),
        )
        return yield* Effect.provideService(httpEffect, CurrentUser, user)
      }),
    })
  }),
)
