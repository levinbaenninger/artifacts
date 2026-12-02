import type { Artifact } from "@artifacts/domain"
import { Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { buttonVariants } from "#ui/button"
import { Badge, Card, CodeBlock } from "#ui/surface"
import { formatRelative, kindLabel, publishSnippets, visibilityLabel } from "#lib/present"
import { ListArtifacts, queriesLayer } from "../queries.ts"
import { AppRoute } from "../routes.ts"
import { Services } from "../services.ts"
import { failureText } from "./failure.ts"

const ArtifactsPageNoDeps = Html.component({
  name: "ArtifactsPage",
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  queries: { artifacts: { query: ListArtifacts, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {},
  head: () => [Head.title("Artifacts")],
  view: (h) => {
    const now = Date.now()
    const href = (a: Artifact) => AppRoute.Artifact.href({ params: { id: a.id } })
    const meta = (a: Artifact) => [
      Badge(h).children(kindLabel(a.kind)),
      Badge(h, { tone: a.visibility === "link" ? "brand" : "neutral" }).children(visibilityLabel(a.visibility)),
    ]

    const table = (artifacts: ReadonlyArray<Artifact>) =>
      Card(h, { class: "hidden overflow-hidden md:block" }).children(
        h.table.class("w-full text-left text-[13px]").children(
          h.thead
            .class("border-b bg-muted/50 text-xs text-muted-foreground")
            .children(
              h.tr(
                h.th.class("px-4 py-2.5 font-medium").children("Title"),
                h.th.class("px-4 py-2.5 font-medium").children("Kind"),
                h.th.class("px-4 py-2.5 font-medium").children("Visibility"),
                h.th.class("px-4 py-2.5 text-right font-medium").children("Version"),
                h.th.class("px-4 py-2.5 text-right font-medium").children("Updated"),
              ),
            ),
          h.tbody.class("divide-y").children(
            artifacts.map((a) =>
              h.tr
                .key(a.id)
                .class("transition-colors hover:bg-accent/50")
                .children(
                  h.td
                    .class("max-w-0 w-1/2 px-4 py-3")
                    .children(
                      h.a.attr("href", href(a)).class("block truncate font-medium hover:underline").children(a.title),
                    ),
                  h.td.class("px-4 py-3").children(Badge(h).children(kindLabel(a.kind))),
                  h.td
                    .class("px-4 py-3")
                    .children(
                      Badge(h, { tone: a.visibility === "link" ? "brand" : "neutral" }).children(
                        visibilityLabel(a.visibility),
                      ),
                    ),
                  h.td.class("px-4 py-3 text-right font-mono text-xs tabular-nums").children(`v${a.latestVersion}`),
                  h.td
                    .class("px-4 py-3 text-right whitespace-nowrap text-muted-foreground")
                    .children(formatRelative(a.updatedAt, now)),
                ),
            ),
          ),
        ),
      )

    const cards = (artifacts: ReadonlyArray<Artifact>) =>
      h.ul.class("flex flex-col gap-2 md:hidden").children(
        artifacts.map((a) =>
          h.li.key(a.id).children(
            h.a
              .attr("href", href(a))
              .class("block rounded-lg border bg-card p-4 shadow-sm transition-colors hover:bg-accent/50")
              .children(
                h.p.class("truncate font-medium").children(a.title),
                h.div
                  .class("mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground")
                  .children(
                    ...meta(a),
                    h.span.class("ml-auto").children(`v${a.latestVersion} · ${formatRelative(a.updatedAt, now)}`),
                  ),
              ),
          ),
        ),
      )

    const empty = () => {
      const snippets = publishSnippets(location.origin)
      return Card(h, { class: "flex flex-col gap-4 p-6" }).children(
        h.div(
          h.h2.class("text-base font-semibold").children("No artifacts yet"),
          h.p
            .class("mt-1 text-[13px] text-muted-foreground")
            .children(
              "Agents publish HTML or Markdown here over HTTP. Create an API key, then publish with curl or the CLI.",
            ),
        ),
        h.a
          .attr("href", AppRoute.Keys.href())
          .class(buttonVariants({ variant: "outline", class: "self-start" }))
          .children("Create an API key"),
        h.div
          .class("flex flex-col gap-1.5")
          .children(
            h.p.class("text-xs font-medium text-muted-foreground").children("curl"),
            CodeBlock(h, snippets.curl, { label: "Publish with curl" }),
          ),
        h.div
          .class("flex flex-col gap-1.5")
          .children(
            h.p.class("text-xs font-medium text-muted-foreground").children("CLI"),
            CodeBlock(h, snippets.cli, { label: "Publish with the CLI" }),
          ),
      )
    }

    return h.section.class("flex flex-col gap-4").children(
      h.div
        .class("flex items-baseline justify-between gap-4")
        .children(
          h.h1.class("text-lg font-semibold").children("Artifacts"),
          AsyncResult.isSuccess(h.queries.artifacts) &&
            h.p.class("text-xs text-muted-foreground").children(`${h.queries.artifacts.value.length} total`),
        ),
      AsyncResult.match(h.queries.artifacts, {
        onInitial: () => h.p.attr("role", "status").class("text-muted-foreground").children("Loading artifacts…"),
        onFailure: (failure) =>
          h.p
            .attr("role", "alert")
            .class("text-destructive")
            .children(failureText(failure, "Couldn't load your artifacts.")),
        onSuccess: ({ value }) => (value.length === 0 ? empty() : h.div(table(value), cards(value))),
      }),
    )
  },
})

export const ArtifactsPage = ArtifactsPageNoDeps.pipe(Component.provide(queriesLayer.pipe(Layer.provide(Services))))
