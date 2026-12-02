import {
  AppConfig,
  Artifact,
  ArtifactId,
  ArtifactNotFound,
  ArtifactView,
  Me,
  ShareView,
  Unauthorized,
  Version,
  VersionNotFound,
} from "@artifacts/domain"
import { Duration, Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Query } from "effect/ui"
import { ApiClient, orRequestFailed, RequestFailed } from "./api/ApiClient.ts"
import { ApiKeySummary, Auth, AuthFailed } from "./api/Auth.ts"
import { refreshDelayMs } from "#lib/present"

/** Everything that depends on who is signed in. Sign-in and sign-out invalidate it. */
export const SessionTag = Query.Tag("session")
/** Artifact rows and views. Owner mutations invalidate it. */
export const ArtifactsTag = Query.Tag("artifacts")
export const ApiKeysTag = Query.Tag("api-keys")

const viewArgs = { id: ArtifactId, version: Schema.optional(Version) }

/** Re-fetch a view shortly before its signed content link expires. */
const beforeLinkExpires = (
  result:
    | AsyncResult.Success<{ readonly content: { readonly expiresAt: number } }, unknown>
    | AsyncResult.Failure<unknown, unknown>,
) =>
  AsyncResult.isSuccess(result)
    ? Duration.millis(refreshDelayMs(result.value.content.expiresAt, Date.now()))
    : undefined

export class GetConfig extends Query.Service<GetConfig>()("web/GetConfig", {
  success: AppConfig,
  error: RequestFailed,
  staleTime: "Infinity",
}) {}

export class GetMe extends Query.Service<GetMe>()("web/GetMe", {
  success: Me,
  error: Schema.Union([Unauthorized, RequestFailed]),
  staleTime: "1 minute",
  tags: [SessionTag],
}) {}

export class ListArtifacts extends Query.Service<ListArtifacts>()("web/ListArtifacts", {
  success: Schema.Array(Artifact),
  error: Schema.Union([Unauthorized, RequestFailed]),
  staleTime: "10 seconds",
  tags: [SessionTag, ArtifactsTag],
}) {}

export class GetArtifact extends Query.Service<GetArtifact>()("web/GetArtifact", {
  args: viewArgs,
  success: ArtifactView,
  error: Schema.Union([Unauthorized, ArtifactNotFound, VersionNotFound, RequestFailed]),
  staleTime: "1 minute",
  refetchInterval: beforeLinkExpires,
  tags: [SessionTag, ArtifactsTag],
}) {}

export class GetShare extends Query.Service<GetShare>()("web/GetShare", {
  args: viewArgs,
  success: ShareView,
  error: Schema.Union([ArtifactNotFound, VersionNotFound, RequestFailed]),
  staleTime: "1 minute",
  refetchInterval: beforeLinkExpires,
}) {}

export class ListApiKeys extends Query.Service<ListApiKeys>()("web/ListApiKeys", {
  success: Schema.Array(ApiKeySummary),
  error: AuthFailed,
  staleTime: "30 seconds",
  tags: [SessionTag, ApiKeysTag],
}) {}

/** Every query's fetcher. Needs `ApiClient` and `Auth`. */
export const queriesLayer = Layer.mergeAll(
  GetConfig.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return () => orRequestFailed(api.meta.config())
    }),
  ),
  GetMe.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return () => orRequestFailed(api.account.me())
    }),
  ),
  ListArtifacts.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return () => orRequestFailed(api.artifacts.list())
    }),
  ),
  GetArtifact.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return ({ id, version }) =>
        orRequestFailed(api.artifacts.get({ params: { id }, query: version === undefined ? {} : { version } }))
    }),
  ),
  GetShare.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return ({ id, version }) =>
        orRequestFailed(api.share.get({ params: { id }, query: version === undefined ? {} : { version } }))
    }),
  ),
  ListApiKeys.toLayer(
    Effect.gen(function* () {
      const auth = yield* Auth
      return () => auth.listApiKeys
    }),
  ),
)
