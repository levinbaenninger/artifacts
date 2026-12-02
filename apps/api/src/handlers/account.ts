import { Api, CurrentUser, Me } from "@artifacts/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const AccountLive = HttpApiBuilder.group(Api, "account", (handlers) =>
  handlers.handle("me", () => Effect.map(CurrentUser, (user) => new Me(user))),
)
