import { Effect, Layer, Redacted, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Dialog, ToastProvider } from "effect/ui/kit"
import { Button } from "#ui/button"
import {
  DialogBackdrop,
  DialogCloseIcon,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog"
import { Input } from "#ui/input"
import { Card } from "#ui/surface"
import { formatRelative } from "#lib/present"
import { type ApiKeySummary, Auth } from "../api/Auth.ts"
import { CopyText, toast } from "../commands.ts"
import { ApiKeysTag, ListApiKeys, queriesLayer } from "../queries.ts"
import { Services } from "../services.ts"

const KeyRef = Schema.Struct({ id: Schema.String, name: Schema.String })

const KeysMessage = UiSchema.TaggedEnum({
  UpdatedName: { name: Schema.String },
  SubmittedCreate: {},
  SucceededCreate: { name: Schema.String, key: Schema.Redacted(Schema.String) },
  ClickedCopyKey: {},
  CopiedKey: { ok: Schema.Boolean },
  DismissedKey: {},
  OpenedRevoke: { key: KeyRef },
  ClosedRevoke: {},
  ConfirmedRevoke: {},
  SucceededRevoke: { name: Schema.String },
  FailedRequest: { message: Schema.String },
})

class CreateApiKey extends Command.Service<CreateApiKey>()("web/CreateApiKey", {
  args: { name: Schema.String },
  success: KeysMessage,
  invalidates: () => [ApiKeysTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* Auth
      return ({ name }) =>
        auth.createApiKey(name).pipe(
          Effect.match({
            onSuccess: ({ key }) => KeysMessage.SucceededCreate({ name, key }),
            onFailure: ({ message }) => KeysMessage.FailedRequest({ message }),
          }),
        )
    }),
  )
}

class RevokeApiKey extends Command.Service<RevokeApiKey>()("web/RevokeApiKey", {
  args: { key: KeyRef },
  success: KeysMessage,
  invalidates: () => [ApiKeysTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* Auth
      return ({ key }) =>
        auth.revokeApiKey(key.id).pipe(
          Effect.match({
            onSuccess: () => KeysMessage.SucceededRevoke({ name: key.name }),
            onFailure: ({ message }) => KeysMessage.FailedRequest({ message }),
          }),
        )
    }),
  )
}

const keyName = (key: ApiKeySummary) => key.name ?? "Unnamed key"

const KeysPageNoDeps = Html.component({
  name: "KeysPage",
  // The new secret lives only here, shown once. A Redacted in the Model also keeps it out of Back/forward restore.
  model: Schema.Struct({
    name: Schema.String,
    created: Schema.NullOr(Schema.Struct({ name: Schema.String, key: Schema.Redacted(Schema.String) })),
    revoking: Schema.NullOr(KeyRef),
  }),
  message: KeysMessage,
  queries: { keys: { query: ListApiKeys, args: () => ({}) } },
}).make({
  init: () => ({ name: "", created: null, revoking: null }),
  update: ($, message) =>
    KeysMessage.match(message, {
      UpdatedName: ({ name }) => $.evolve({ name }),
      SubmittedCreate: () => {
        const name = $.model.name.trim()
        return name === "" ? $.model : $.evolve({ created: null }).run(CreateApiKey.make({ name }))
      },
      SucceededCreate: ({ name, key }) => $.evolve({ name: "", created: { name, key } }),
      ClickedCopyKey: () =>
        $.model.created === null
          ? $.model
          : $.run(
              CopyText.make({ text: Redacted.value($.model.created.key) }).pipe(
                Command.map((ok) => KeysMessage.CopiedKey({ ok })),
              ),
            ),
      CopiedKey: ({ ok }) =>
        $.send(
          ToastProvider,
          ok ? toast("success", "Key copied") : toast("error", "Couldn't copy. Select the key and copy it."),
        ),
      DismissedKey: () => $.evolve({ created: null }),
      OpenedRevoke: ({ key }) => $.evolve({ revoking: key }),
      ClosedRevoke: () => $.evolve({ revoking: null }),
      ConfirmedRevoke: () =>
        $.model.revoking === null ? $.model : $.run(RevokeApiKey.make({ key: $.model.revoking })),
      SucceededRevoke: ({ name }) =>
        $.evolve({ revoking: null }).send(ToastProvider, toast("success", "Key revoked", `“${name}” no longer works.`)),
      FailedRequest: ({ message }) => $.send(ToastProvider, toast("error", "Something went wrong", message)),
    }),
  head: () => [Head.title("API keys")],
  view: (h, model) => {
    const now = Date.now()

    const createForm = h.form
      .attr("aria-label", "Create an API key")
      .class("flex flex-col gap-2 sm:flex-row")
      .on("submit", KeysMessage.SubmittedCreate())
      .children(
        Input(h, {
          props: { value: model.name },
          onUpdate: ({ value }) => KeysMessage.UpdatedName({ name: value }),
        }).attrs({
          "aria-label": "Key name",
          placeholder: "Name, e.g. claude-code on laptop",
          maxlength: "64",
          required: "",
        }),
        Button(h, { loading: h.isRunning(CreateApiKey), props: { type: "submit" } }).children("Create key"),
      )

    const secret = (created: { readonly name: string; readonly key: Redacted.Redacted<string> }) =>
      Card(h, { class: "flex flex-col gap-3 border-brand/40 bg-brand-wash p-4" })
        .attr("role", "status")
        .children(
          h.div(
            h.p.class("font-medium").children(`New key “${created.name}”`),
            h.p.class("text-[13px] text-muted-foreground").children("Copy it now. You won't be able to see it again."),
          ),
          h.div.class("flex flex-col gap-2 sm:flex-row").children(
            Input(h, { props: { value: Redacted.value(created.key) } })
              .attrs({ "aria-label": "New API key", readonly: "" })
              .class("font-mono text-xs"),
            h.div
              .class("flex gap-2")
              .children(
                Button(h, { onPress: KeysMessage.ClickedCopyKey() }).children("Copy"),
                Button(h, { variant: "outline", onPress: KeysMessage.DismissedKey() }).children("Done"),
              ),
          ),
        )

    const list = (keys: ReadonlyArray<ApiKeySummary>) =>
      keys.length === 0
        ? h.p.class("text-[13px] text-muted-foreground").children("No keys yet.")
        : Card(h).children(
            h.ul
              .attr("aria-label", "API keys")
              .class("divide-y")
              .children(
                keys.map((key) =>
                  h.li
                    .key(key.id)
                    .class("flex items-center gap-3 px-4 py-3")
                    .children(
                      h.div
                        .class("min-w-0 flex-1")
                        .children(
                          h.p.class("truncate text-[13px] font-medium").children(keyName(key)),
                          h.p
                            .class("text-xs text-muted-foreground")
                            .children(
                              h.span.class("font-mono").children(`${key.start ?? "art_"}…`),
                              ` · created ${formatRelative(Date.parse(key.createdAt), now)}`,
                            ),
                        ),
                      Button(h, {
                        variant: "ghost",
                        size: "sm",
                        class: "text-destructive",
                        onPress: KeysMessage.OpenedRevoke({ key: { id: key.id, name: keyName(key) } }),
                      })
                        .attr("aria-label", `Revoke ${keyName(key)}`)
                        .children("Revoke"),
                    ),
                ),
              ),
          )

    const revokeDialog = Dialog(h, {
      props: { open: model.revoking !== null },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => KeysMessage.ClosedRevoke(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div(
          dialog.portal(h.div)?.children(
            DialogBackdrop(h, dialog),
            DialogViewport(h, dialog).children(
              DialogPopup(h, dialog).children(
                DialogHeader(h).children(
                  DialogTitle(h, dialog).children("Revoke this key?"),
                  DialogDescription(h, dialog).children(
                    `Agents using “${model.revoking?.name ?? ""}” will get 401 Unauthorized. This can't be undone.`,
                  ),
                ),
                DialogFooter(h).children(
                  Button(h, { variant: "outline", element: dialog.close(h.button) }).children("Cancel"),
                  Button(h, {
                    variant: "destructive",
                    loading: h.isRunning(RevokeApiKey),
                    onPress: KeysMessage.ConfirmedRevoke(),
                  }).children("Revoke key"),
                ),
                DialogCloseIcon(h, dialog),
              ),
            ),
          ),
        ),
    })

    return h.section.class("flex max-w-2xl flex-col gap-5").children(
      h.div(
        h.h1.class("text-lg font-semibold").children("API keys"),
        h.p
          .class("mt-1 text-[13px] text-muted-foreground")
          .children("Agents publish with a key as a bearer token: Authorization: Bearer art_…"),
      ),
      createForm,
      model.created !== null && secret(model.created),
      AsyncResult.match(h.queries.keys, {
        onInitial: () => h.p.attr("role", "status").class("text-muted-foreground").children("Loading keys…"),
        onFailure: () => h.p.attr("role", "alert").class("text-destructive").children("Couldn't load your keys."),
        onSuccess: ({ value }) => list(value),
      }),
      revokeDialog,
    )
  },
})

export const KeysPage = KeysPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(queriesLayer, CreateApiKey.layer, RevokeApiKey.layer).pipe(Layer.provide(Services))),
)
