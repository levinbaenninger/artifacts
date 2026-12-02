import { Schema } from "effect"
import { Head, Router, UiSchema } from "effect/ui"
import { Html, HtmlHead } from "effect/ui/html"
import { ToastProvider } from "effect/ui/kit"
import { buttonVariants } from "#ui/button"
import { Toaster } from "#ui/toast"
import { OwnerLayout } from "./pages/OwnerLayout.ts"
import { SharePage } from "./pages/SharePage.ts"
import { SignInPage } from "./pages/SignInPage.ts"
import { AppRoute } from "./routes.ts"

const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } })

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
}).make({
  init: ($) => ({ route: $.props.route }),
  update: { ChangedRoute: (_, { route }) => ({ route }) },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: () => [Head.titleTemplate((title) => `${title} · artifacts`), HtmlHead.lang("en")],
  view: (h, { route }) =>
    ToastProvider(h, {
      props: { limit: 3 },
      view: (toasts) =>
        h.div(
          AppRoute.match(route, {
            SignIn: (route) =>
              SignInPage(h, { key: "sign-in", props: { next: route.search.next, invite: route.search.invite } }),
            Share: (route) =>
              SharePage(h, { key: AppRoute.printPath(route), props: { id: route.params.id, version: route.search.v } }),
            // One layout instance across owner pages, so the header and the session check persist.
            Artifacts: (route) => OwnerLayout(h, { key: "owner", props: { route } }),
            Artifact: (route) => OwnerLayout(h, { key: "owner", props: { route } }),
            Keys: (route) => OwnerLayout(h, { key: "owner", props: { route } }),
            NotFound: () =>
              h.main.class("flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center").children(
                h.h1.class("text-lg font-semibold").children("Page not found"),
                h.a
                  .attr("href", AppRoute.Artifacts.href())
                  .class(buttonVariants({ variant: "outline" }))
                  .children("Go to your artifacts"),
              ),
          }),
          Toaster(h, toasts),
        ),
    }),
})
