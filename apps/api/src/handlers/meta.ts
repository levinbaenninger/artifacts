import { Api, AppConfig } from "@artifacts/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { RuntimeEnv } from "../RuntimeEnv.ts"
import * as SignupPolicy from "../SignupPolicy.ts"

export const MetaLive = HttpApiBuilder.group(
  Api,
  "meta",
  Effect.fn(function* (handlers) {
    const env = yield* RuntimeEnv
    return handlers.handle("config", () =>
      Effect.sync(() => {
        const { AUTH_MODE, SIGNUP_ALLOWED_EMAILS, SIGNUP_INVITE_CODE } = env()
        return new AppConfig({
          authMethods: [AUTH_MODE],
          signUpOpen: SignupPolicy.isOpen(SignupPolicy.parse(SIGNUP_ALLOWED_EMAILS, SIGNUP_INVITE_CODE)),
        })
      }),
    )
  }),
)
