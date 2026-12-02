import { Effect, Layer, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { BrowserHost, Html } from "effect/ui/html"
import { Button } from "#ui/button"
import "./styles/tailwind.css"

const Smoke = Html.component({
  name: "Smoke",
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Clicked: {} }),
}).make({
  init: () => ({}),
  update: { Clicked: ($) => $.model },
  view: (h) => h.div.class("p-6").children(Button(h, {}).children("effect/ui mounted")),
})

Layer.launch(BrowserHost.mount(Smoke, {}, document.getElementById("app")!)).pipe(Effect.runFork)
