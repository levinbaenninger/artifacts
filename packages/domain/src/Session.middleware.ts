import { Schema } from "effect"
import { RpcMiddleware } from "effect/rpc"
import { CurrentActor } from "./CurrentActor.context.ts"

export class Unauthorized extends Schema.TaggedError<Unauthorized, { readonly brand: unique symbol }>()(
  "Unauthorized",
  {},
) {}

/** Provides the signed-in user or the API key's owner. The server implements it over Better Auth. */
export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()("Artifacts/Session", {
  error: Unauthorized,
}) {}
