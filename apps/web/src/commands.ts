import { Effect, Schema } from "effect"
import { Command } from "effect/ui"

/** Writes to the clipboard. The write starts before any wait, so it keeps the click's user activation. */
export const CopyText = Command.make("web/CopyText", { args: { text: Schema.String } }, ({ text }) =>
  Effect.isSuccess(Effect.tryPromise(() => navigator.clipboard.writeText(text))),
)

type ToastType = "success" | "error" | "info"

/** A `ToastProvider` request, for `$.send(ToastProvider, toast(...))`. */
export const toast = (type: ToastType, title: string, description?: string) =>
  ({
    _tag: "RequestedAdd",
    toast: { id: `${type}-${title}-${Date.now()}`, title, type, ...(description === undefined ? {} : { description }) },
  }) as const
