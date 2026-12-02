import { Api, AppConfig } from "@artifacts/domain"
import { env } from "cloudflare:workers"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import * as SignupPolicy from "../SignupPolicy.ts"

export const MetaLive = HttpApiBuilder.group(Api, "meta", (handlers) =>
  handlers.handle("config", () =>
    Effect.succeed(
      new AppConfig({
        authMethods: [env.AUTH_MODE],
        signUpOpen: SignupPolicy.isOpen(SignupPolicy.parse(env.SIGNUP_ALLOWED_EMAILS)),
      }),
    ),
  ),
)
