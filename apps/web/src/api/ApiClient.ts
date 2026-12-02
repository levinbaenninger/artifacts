import {
  Api,
  ArtifactNotFound,
  ContentTooLarge,
  PublishConflict,
  Unauthorized,
  VersionNotFound,
} from "@artifacts/domain"
import { Context, Effect, Layer, Schema } from "effect"
import { HttpApiClient } from "effect/http-api"

/** Anything that is not a contract error: network, unexpected status, undecodable body. */
export class RequestFailed extends Schema.TaggedError<RequestFailed, { readonly brand: unique symbol }>()(
  "RequestFailed",
  { message: Schema.String },
) {}

const ContractError = Schema.Union([Unauthorized, ArtifactNotFound, VersionNotFound, ContentTooLarge, PublishConflict])
type ContractError = typeof ContractError.Type
const isContractError = Schema.is(ContractError)

/** Keeps the contract's tagged errors and folds every transport failure into `RequestFailed`. */
export const orRequestFailed = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, Extract<E, ContractError> | RequestFailed, R> =>
  Effect.mapError(effect, (error) =>
    isContractError(error)
      ? (error as Extract<E, ContractError>)
      : new RequestFailed({ message: error instanceof Error ? error.message : String(error) }),
  )

/** The typed client for the frozen contract, same origin (`/api/...`). Needs an `HttpClient`. */
export class ApiClient extends Context.Service<ApiClient, HttpApiClient.ForApi<typeof Api>>()("web/ApiClient") {
  static readonly layer = Layer.effect(ApiClient, HttpApiClient.make(Api))
}
