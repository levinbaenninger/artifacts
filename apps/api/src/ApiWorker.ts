import * as Cloudflare from "@alchemy.run/cloudflare"
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import { Api } from "@artifacts/domain"
import * as Http from "alchemy/Http"
import { Effect, Layer, type Scope } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { getAuth } from "./auth.ts"
import { AuthenticationLive } from "./Authentication.ts"
import { AccountLive } from "./handlers/account.ts"
import { ArtifactsLive } from "./handlers/artifacts.ts"
import { MetaLive } from "./handlers/meta.ts"
import { ShareLive } from "./handlers/share.ts"
import { hostArtifacts } from "./Hosting.ts"
import { apiProps } from "./Resources.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const PublicApi = HttpApiBuilder.layer(Api).pipe(
  Layer.provide([AccountLive, ArtifactsLive, ShareLive, MetaLive]),
  Layer.provide(AuthenticationLive),
  Layer.provide(Http.Platform),
)

/**
 * The api Worker. Its init runs in workerd at isolate start and in Node while the stack is planned; there,
 * `layerDurableObjects` declares one Durable Object class per aggregate, view and projection.
 */
export default class ApiWorker extends Cloudflare.Worker<ApiWorker>()(
  "Api",
  Effect.map(apiProps, (props) => ({ ...props, main: import.meta.url })),
  Effect.gen(function* () {
    const env = yield* RuntimeEnv
    const api = yield* HttpRouter.toHttpEffect(PublicApi)
    // Better Auth owns /api/auth/*, including the API-key routes the SPA uses; the HttpApi serves the rest.
    const handler = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      if (!new URL(request.url, "http://localhost").pathname.startsWith("/api/auth/")) return yield* api
      const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie)
      return HttpServerResponse.fromWeb(yield* Effect.promise(() => getAuth(env()).handler(web)))
    })
    // The handlers reach the hosted model per request; it was built once, here.
    const hosted =
      yield* Effect.context<
        Exclude<Effect.Services<typeof handler>, HttpServerRequest.HttpServerRequest | Scope.Scope>
      >()
    return { fetch: Effect.provide(handler, hosted) }
  }).pipe(Effect.provide(hostArtifacts(DomainCloudflare.layerDurableObjects()))),
) {}
