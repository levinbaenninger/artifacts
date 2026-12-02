import { Api } from "@artifacts/domain"
import { Effect, Layer, Scheduler } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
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

/** Better Auth owns /api/auth/*, including the API-key routes the SPA uses. */
const AuthRoutes = HttpRouter.add(
  "*",
  "/api/auth/*",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest)
    return HttpServerResponse.fromWeb(yield* Effect.promise(() => getAuth().handler(request)))
  }),
)

const ApiRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide([AccountLive, ArtifactsLive, ShareLive, MetaLive]),
  Layer.provide(AuthenticationLive),
  Layer.provide(Publisher.layer),
  Layer.provide(Artifacts.layer),
)

const App = Layer.mergeAll(ApiRoutes, AuthRoutes).pipe(
  Layer.provide(Db.layer),
  Layer.provide(HttpServer.layerServices),
  Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))),
)

// Module scope: fibers started inside fetch would capture that request's async context. [S3]
const { handler } = HttpRouter.toWebHandler(App)

export default { fetch: (request: Request) => handler(request) } satisfies ExportedHandler<Cloudflare.Env>
