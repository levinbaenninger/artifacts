import { ArtifactId, Version } from "@artifacts/domain"
import { Schema } from "effect"
import { Route, Router } from "effect/ui"

const versionSearch = { v: Schema.optional(Version) }

export const AppRoute = Route.union({
  SignIn: Route.make("/sign-in", {
    search: { next: Schema.optional(Schema.String), invite: Schema.optional(Schema.String) },
  }),
  Artifacts: Route.make("/"),
  Artifact: Route.make("/a/:id", { params: { id: ArtifactId }, search: versionSearch }),
  Share: Route.make("/s/:id", { params: { id: ArtifactId }, search: versionSearch }),
  Keys: Route.make("/settings/keys"),
  NotFound: Route.make("/*"),
})
export type AppRoute = typeof AppRoute.Type

export const AppNavigation = Router.navigable(AppRoute)
