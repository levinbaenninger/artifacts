import { Effect, Layer, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button, buttonVariants } from "#ui/button"
import { Auth } from "../api/Auth.ts"
import { GetMe, queriesLayer, SessionTag } from "../queries.ts"
import { AppNavigation, AppRoute } from "../routes.ts"
import { Services } from "../services.ts"
import { ArtifactPage } from "./ArtifactPage.ts"
import { ArtifactsPage } from "./ArtifactsPage.ts"
import { KeysPage } from "./KeysPage.ts"

export const OwnerRoute = AppRoute.subset(["Artifacts", "Artifact", "Keys"])

const OwnerLayoutMessage = UiSchema.TaggedEnum({
  LostSession: {},
  ClickedSignOut: {},
  SucceededSignOut: {},
  FailedSignOut: {},
})

class SignOut extends Command.Service<SignOut>()("web/SignOut", {
  success: OwnerLayoutMessage,
  invalidates: () => [SessionTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* Auth
      return () =>
        auth.signOut.pipe(
          Effect.match({
            onSuccess: () => OwnerLayoutMessage.SucceededSignOut(),
            onFailure: () => OwnerLayoutMessage.FailedSignOut(),
          }),
        )
    }),
  )
}

const isUnauthorized = (result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>) =>
  AsyncResult.isFailure(result) &&
  !result.waiting &&
  Option.exists(AsyncResult.error(result), (error) => error._tag === "Unauthorized")

/** Chrome for every signed-in page. Shows the page only once `account.me` succeeds; a 401 goes to /sign-in. */
const OwnerLayoutNoDeps = Html.component({
  name: "OwnerLayout",
  props: Schema.Struct({ route: OwnerRoute }),
  model: Schema.Struct({}),
  message: OwnerLayoutMessage,
  queries: {
    me: {
      query: GetMe,
      args: () => ({}),
      onChange: (result) => (isUnauthorized(result) ? OwnerLayoutMessage.LostSession() : undefined),
    },
  },
}).make({
  init: () => ({}),
  update: {
    LostSession: ($) =>
      $.run(AppNavigation.SignIn.replace({ search: { next: AppRoute.print($.props.route) } }).pipe(Command.asNoop)),
    ClickedSignOut: ($) => $.run(SignOut.make()),
    SucceededSignOut: ($) => $.run(AppNavigation.SignIn.push().pipe(Command.asNoop)),
    FailedSignOut: ($) => $.model,
  },
  view: (h) => {
    const route = h.props.route
    const nav = (label: string, href: string, active: boolean) =>
      h.a
        .attrs({ href, "aria-current": active ? "page" : undefined })
        .class(
          buttonVariants({
            variant: "ghost",
            size: "sm",
            class: active ? "bg-accent text-accent-foreground" : "text-muted-foreground",
          }),
        )
        .children(label)

    const crashed = () =>
      h.p.attr("role", "alert").class("text-destructive").children("This page failed to render. Reload to try again.")
    const page = () => {
      switch (route._tag) {
        case "Artifacts":
          return ArtifactsPage(h, { key: AppRoute.printPath(route), fallback: crashed })
        case "Artifact":
          return ArtifactPage(h, {
            key: AppRoute.printPath(route),
            props: { id: route.params.id, version: route.search.v },
            fallback: crashed,
          })
        case "Keys":
          return KeysPage(h, { key: AppRoute.printPath(route), fallback: crashed })
      }
    }

    return h.div.class("flex min-h-dvh flex-col").children(
      h.header.class("sticky top-0 z-10 border-b bg-background/90 backdrop-blur").children(
        h.div.class("mx-auto flex h-14 max-w-6xl items-center gap-1 px-4 sm:gap-2").children(
          h.a
            .attr("href", AppRoute.Artifacts.href())
            .class("mr-2 font-mono text-sm font-semibold tracking-tight sm:mr-4")
            .children("artifacts"),
          nav("Artifacts", AppRoute.Artifacts.href(), route._tag !== "Keys"),
          nav("API keys", AppRoute.Keys.href(), route._tag === "Keys"),
          h.div.class("ml-auto flex items-center gap-2").children(
            AsyncResult.isSuccess(h.queries.me) &&
              h.span
                .class("hidden max-w-48 truncate text-xs text-muted-foreground sm:inline")
                .children(h.queries.me.value.email),
            Button(h, {
              variant: "ghost",
              size: "sm",
              loading: h.isRunning(SignOut),
              onPress: OwnerLayoutMessage.ClickedSignOut(),
            }).children("Sign out"),
          ),
        ),
      ),
      h.main.class("mx-auto w-full max-w-6xl flex-1 px-4 py-6").children(
        AsyncResult.match(h.queries.me, {
          onInitial: () => h.p.attr("role", "status").class("text-muted-foreground").children("Loading…"),
          onFailure: () => h.p.attr("role", "status").class("text-muted-foreground").children("Checking your session…"),
          onSuccess: () => page(),
        }),
      ),
    )
  },
})

export const OwnerLayout = OwnerLayoutNoDeps.pipe(
  Component.provide(Layer.mergeAll(queriesLayer, SignOut.layer).pipe(Layer.provide(Services))),
)
