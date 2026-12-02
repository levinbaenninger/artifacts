import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

/** The attributes plan §6 fixes for embedded artifacts: scripts run, but in an opaque origin. */
export const SANDBOX = "allow-scripts allow-popups allow-forms allow-modals"

/**
 * The sandboxed artifact iframe. It loads `initialUrl` once and ignores later props, so a background refresh of the
 * signed link doesn't reload the artifact. Re-key it to load a new link. Place it in a flex parent to fill it.
 */
export const ContentFrame = Html.component({
  name: "ContentFrame",
  props: Schema.Struct({ initialUrl: Schema.String, title: Schema.String }),
  model: Schema.Struct({ url: Schema.String }),
  message: UiSchema.TaggedEnum({}),
}).make({
  init: ($) => ({ url: $.props.initialUrl }),
  update: {},
  view: (h, { url }) =>
    h.iframe
      .attrs({ src: url, sandbox: SANDBOX, title: h.props.title, referrerpolicy: "no-referrer" })
      .class("block min-h-[60dvh] w-full flex-1 self-stretch rounded-lg border bg-white"),
})

/** Stands in for the frame while a dead cached link is being re-fetched. */
export const refreshingLink = <Msg>(h: Html.H<Msg>) =>
  h.p
    .attr("role", "status")
    .class("grid min-h-[60dvh] flex-1 place-items-center rounded-lg border text-[13px] text-muted-foreground")
    .children("Refreshing link…")
