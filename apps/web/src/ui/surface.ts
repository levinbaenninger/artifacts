// Card, badge and code block: effectcn has none of these, so they are plain view functions over the tokens.
import type { Html } from "effect/ui/html"
import { cn } from "#lib/cn"

interface ClassOption {
  readonly class?: string | undefined
}

export const Card = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("rounded-lg border bg-card text-card-foreground shadow-sm", options.class))

const tones = {
  neutral: "border-border bg-muted text-muted-foreground",
  brand: "border-transparent bg-brand-wash text-foreground",
} as const

export const Badge = <Msg>(h: Html.H<Msg>, options: ClassOption & { readonly tone?: keyof typeof tones } = {}) =>
  h.span.class(
    cn(
      "inline-flex h-5 items-center rounded-sm border px-1.5 text-[11px] font-medium whitespace-nowrap",
      tones[options.tone ?? "neutral"],
      options.class,
    ),
  )

export const CodeBlock = <Msg>(h: Html.H<Msg>, code: string, options: ClassOption & { readonly label: string }) =>
  h.pre
    .attrs({ "aria-label": options.label, tabindex: "0" })
    .class(
      cn("overflow-x-auto rounded-md border bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed", options.class),
    )
    .children(h.code(code))
