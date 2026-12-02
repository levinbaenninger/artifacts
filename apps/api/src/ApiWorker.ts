import * as Cloudflare from "@alchemy.run/cloudflare"
import { Api } from "@artifacts/domain"
import * as Http from "alchemy/Http"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Artifacts } from "./Artifacts.ts"
import { getAuth } from "./auth.ts"
import { AuthenticationLive } from "./Authentication.ts"
import { Db } from "./db/Db.ts"
import { AccountLive } from "./handlers/account.ts"
import { ArtifactsLive } from "./handlers/artifacts.ts"
import { MetaLive } from "./handlers/meta.ts"
import { ShareLive } from "./handlers/share.ts"
import { Publisher } from "./Publisher.ts"
import { apiProps } from "./Resources.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const ApiRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide([AccountLive, ArtifactsLive, ShareLive, MetaLive]),
  Layer.provide(AuthenticationLive),
  Layer.provide(Publisher.layer),
  Layer.provide(Artifacts.layer),
  Layer.provide(Db.layer),
  Layer.provide(Http.Platform),
)

/** The api Worker. Its init runs in workerd at isolate start and in Node while the stack is planned. */
export default class ApiWorker extends Cloudflare.Worker<ApiWorker>()(
  "Api",
  Effect.map(apiProps, (props) => ({ ...props, main: import.meta.url })),
  Effect.gen(function* () {
    const env = yield* RuntimeEnv
    const api = yield* HttpRouter.toHttpEffect(ApiRoutes)
    return {
      // Better Auth owns /api/auth/*, including the API-key routes the SPA uses; the HttpApi serves the rest.
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        if (!new URL(request.url, "http://localhost").pathname.startsWith("/api/auth/")) return yield* api
        const web = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie)
        return HttpServerResponse.fromWeb(yield* Effect.promise(() => getAuth(env()).handler(web)))
      }),
    }
  }).pipe(Effect.provide(RuntimeEnv.layer)),
) {}
