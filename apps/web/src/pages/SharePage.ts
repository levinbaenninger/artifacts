import { ArtifactId, type ShareView, Version } from "@artifacts/domain"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Badge } from "#ui/surface"
import { formatRelative, isLinkLive, kindLabel } from "#lib/present"
import { GetShare, queriesLayer } from "../queries.ts"
import { Services } from "../services.ts"
import { ContentFrame, refreshingLink } from "./ContentFrame.ts"
import { failureText } from "./failure.ts"

/** The public view of a `link` artifact: no auth, no history, minimal chrome. */
const SharePageNoDeps = Html.component({
  name: "SharePage",
  props: Schema.Struct({ id: ArtifactId, version: Schema.optional(Version) }),
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: { share: { query: GetShare, args: ({ props }) => ({ id: props.id, version: props.version }) } },
}).make({
  init: () => ({}),
  update: {},
  head: ({ queries }) => [
    Head.title(AsyncResult.isSuccess(queries.share) ? queries.share.value.title : "Shared artifact"),
  ],
  view: (h) => {
    const page = (share: ShareView) =>
      h.div.class("flex min-h-dvh flex-col").children(
        h.header
          .class("flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5")
          .children(
            h.h1.class("min-w-0 truncate text-sm font-semibold").children(share.title),
            Badge(h).children(kindLabel(share.kind)),
            h.span
              .class("text-xs text-muted-foreground")
              .children(`v${share.content.version} · updated ${formatRelative(share.updatedAt, Date.now())}`),
            h.span.class("ml-auto font-mono text-xs text-muted-foreground").children("artifacts"),
          ),
        h.div.class("flex flex-1 p-2 sm:p-3").children(
          isLinkLive(share.content.expiresAt, Date.now())
            ? ContentFrame(h, {
                key: String(share.content.version),
                props: { initialUrl: share.content.url, title: share.title },
              })
            : refreshingLink(h),
        ),
      )

    return AsyncResult.match(h.queries.share, {
      onInitial: () => h.p.attr("role", "status").class("p-6 text-muted-foreground").children("Loading…"),
      onFailure: (failure) =>
        h.main
          .class("flex min-h-dvh flex-col items-center justify-center gap-2 px-4 text-center")
          .children(
            h.h1.class("text-lg font-semibold").children("Nothing to see here"),
            h.p
              .attr("role", "alert")
              .class("text-muted-foreground")
              .children(failureText(failure, "Couldn't load this artifact.")),
          ),
      onSuccess: ({ value }) => page(value),
    })
  },
})

export const SharePage = SharePageNoDeps.pipe(Component.provide(queriesLayer.pipe(Layer.provide(Services))))
