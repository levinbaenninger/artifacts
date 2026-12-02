import {
  ArtifactId,
  ArtifactNotFound,
  type ArtifactView,
  UpdateArtifact as UpdateArtifactPayload,
  Version,
} from "@artifacts/domain"
import { Effect, Layer, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Dialog, Select, ToastProvider } from "effect/ui/kit"
import { Button, buttonVariants } from "#ui/button"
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
import {
  SelectIcon,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPopup,
  SelectPositioner,
  SelectTrigger,
  SelectValue,
} from "#ui/select"
import { Badge, Card } from "#ui/surface"
import { Switch, SwitchLabel } from "#ui/switch"
import { cn } from "#lib/cn"
import { formatBytes, formatRelative, isLinkLive, kindLabel, shareUrl } from "#lib/present"
import { ApiClient, orRequestFailed } from "../api/ApiClient.ts"
import { CopyText, toast } from "../commands.ts"
import { ArtifactsTag, GetArtifact, ListArtifacts, queriesLayer } from "../queries.ts"
import { AppNavigation, AppRoute } from "../routes.ts"
import { Services } from "../services.ts"
import { ContentFrame, refreshingLink } from "./ContentFrame.ts"
import { failureText } from "./failure.ts"

/** At most one dialog is open; the rename draft lives only while renaming. */
const DialogState = Schema.Union([
  Schema.TaggedStruct("Closed", {}),
  Schema.TaggedStruct("Renaming", { draft: Schema.String }),
  Schema.TaggedStruct("ConfirmingDelete", {}),
])
const closed = { _tag: "Closed" } as const

const ArtifactMessage = UiSchema.TaggedEnum({
  ToggledVersionPicker: { open: Schema.Boolean },
  PickedVersion: { version: Version },
  ToggledVisibility: { shared: Schema.Boolean },
  ClickedCopyLink: {},
  CopiedLink: { ok: Schema.Boolean },
  ClickedReload: {},
  OpenedRename: {},
  UpdatedDraft: { draft: Schema.String },
  SubmittedRename: {},
  OpenedDelete: {},
  ClosedDialog: {},
  ConfirmedDelete: {},
  SucceededUpdate: { change: Schema.Literals(["renamed", "shared", "private"]) },
  SucceededRemove: {},
  FailedRequest: { message: Schema.String },
})

const errorMessage = (error: { readonly _tag: string }) =>
  error._tag === "RequestFailed" ? "The server didn't answer. Try again." : `${error._tag}`

class UpdateArtifact extends Command.Service<UpdateArtifact>()("web/UpdateArtifact", {
  args: { id: ArtifactId, patch: UpdateArtifactPayload },
  success: ArtifactMessage,
  invalidates: () => [ArtifactsTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return ({ id, patch }) =>
        orRequestFailed(api.artifacts.update({ params: { id }, payload: patch })).pipe(
          Effect.match({
            onSuccess: () =>
              ArtifactMessage.SucceededUpdate({
                change: patch.visibility === undefined ? "renamed" : patch.visibility === "link" ? "shared" : "private",
              }),
            onFailure: (error) => ArtifactMessage.FailedRequest({ message: errorMessage(error) }),
          }),
        )
    }),
  )
}

class RemoveArtifact extends Command.Service<RemoveArtifact>()("web/RemoveArtifact", {
  args: { id: ArtifactId },
  success: ArtifactMessage,
  // Only the list: refetching this page's own view would 404 while we leave it.
  invalidates: () => [ListArtifacts],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return ({ id }) =>
        orRequestFailed(api.artifacts.remove({ params: { id } })).pipe(
          Effect.match({
            onSuccess: () => ArtifactMessage.SucceededRemove(),
            onFailure: (error) =>
              error instanceof ArtifactNotFound
                ? ArtifactMessage.SucceededRemove()
                : ArtifactMessage.FailedRequest({ message: errorMessage(error) }),
          }),
        )
    }),
  )
}

const ArtifactPageNoDeps = Html.component({
  name: "ArtifactPage",
  props: Schema.Struct({ id: ArtifactId, version: Schema.optional(Version) }),
  model: Schema.Struct({ dialog: DialogState, versionPickerOpen: Schema.Boolean, frameReloads: Schema.Int }),
  message: ArtifactMessage,
  queries: {
    view: { query: GetArtifact, args: ({ props }) => ({ id: props.id, version: props.version }) },
  },
}).make({
  init: () => ({ dialog: closed, versionPickerOpen: false, frameReloads: 0 }),
  update: ($, message) => {
    const view = AsyncResult.isSuccess($.queries.view) ? $.queries.view.value : undefined
    return ArtifactMessage.match(message, {
      ToggledVersionPicker: ({ open }) => $.evolve({ versionPickerOpen: open }),
      PickedVersion: ({ version }) =>
        $.evolve({ versionPickerOpen: false }).run(
          AppNavigation.Artifact.replace({
            params: { id: $.props.id },
            search: { v: view !== undefined && version === view.artifact.latestVersion ? undefined : version },
          }).pipe(Command.asNoop),
        ),
      ToggledVisibility: ({ shared }) =>
        $.run(UpdateArtifact.make({ id: $.props.id, patch: { visibility: shared ? "link" : "private" } })),
      ClickedCopyLink: () =>
        $.run(
          CopyText.make({ text: shareUrl(location.origin, $.props.id) }).pipe(
            Command.map((ok) => ArtifactMessage.CopiedLink({ ok })),
          ),
        ),
      CopiedLink: ({ ok }) =>
        $.send(
          ToastProvider,
          ok
            ? toast("success", "Share link copied")
            : toast("error", "Couldn't copy the link", shareUrl(location.origin, $.props.id)),
        ),
      ClickedReload: () => $.evolve({ frameReloads: $.model.frameReloads + 1 }),
      OpenedRename: () => $.evolve({ dialog: { _tag: "Renaming", draft: view?.artifact.title ?? "" } }),
      UpdatedDraft: ({ draft }) => $.evolve({ dialog: { _tag: "Renaming", draft } }),
      SubmittedRename: () => {
        const title = $.model.dialog._tag === "Renaming" ? $.model.dialog.draft.trim() : ""
        return title === "" || title.length > 200
          ? $.model
          : $.evolve({ dialog: closed }).run(UpdateArtifact.make({ id: $.props.id, patch: { title } }))
      },
      OpenedDelete: () => $.evolve({ dialog: { _tag: "ConfirmingDelete" } }),
      ClosedDialog: () => $.evolve({ dialog: closed }),
      ConfirmedDelete: () => $.run(RemoveArtifact.make({ id: $.props.id })),
      SucceededUpdate: ({ change }) =>
        $.send(
          ToastProvider,
          change === "renamed"
            ? toast("success", "Renamed")
            : change === "shared"
              ? toast("success", "Anyone with the link can view", "Copy the share link to send it.")
              : toast("info", "Now private", "The share link no longer works."),
        ),
      SucceededRemove: () =>
        $.evolve({ dialog: closed })
          .run(AppNavigation.Artifacts.push().pipe(Command.asNoop))
          .send(ToastProvider, toast("success", "Artifact deleted")),
      FailedRequest: ({ message }) => $.send(ToastProvider, toast("error", "Something went wrong", message)),
    })
  },
  head: ({ queries }) => [
    Head.title(AsyncResult.isSuccess(queries.view) ? queries.view.value.artifact.title : "Artifact"),
  ],
  view: (h, model) => {
    const now = Date.now()

    const versionPicker = (view: ArtifactView) => {
      const items = view.versions.map((v) => ({ value: String(v.version), label: `Version ${v.version}` }))
      return Select(h, {
        key: "version",
        props: { open: model.versionPickerOpen, items, value: String(view.content.version) },
        onEmit: {
          RequestedOpen: () => ArtifactMessage.ToggledVersionPicker({ open: true }),
          RequestedClose: () => ArtifactMessage.ToggledVersionPicker({ open: false }),
          Picked: ({ value }) =>
            typeof value === "string" && /^[1-9][0-9]*$/.test(value)
              ? ArtifactMessage.PickedVersion({ version: Version.make(Number(value)) })
              : undefined,
          Settled: () => undefined,
        },
        view: (select) =>
          h.div(
            SelectTrigger(h, select, { class: "min-w-32" })
              .attr("aria-label", "Version")
              .children(SelectValue(h, select), SelectIcon(h, select)),
            SelectPositioner(h, select).children(
              SelectPopup(h, select).children(
                view.versions.map((v) =>
                  SelectItem(h, select, { value: String(v.version) }).children(
                    SelectItemText(h, select).children(`Version ${v.version}`),
                    h.span
                      .class("ml-auto pl-3 text-xs text-muted-foreground")
                      .children(formatRelative(v.createdAt, now)),
                    SelectItemIndicator(h, select, { value: String(v.version) }),
                  ),
                ),
              ),
            ),
          ),
      })
    }

    const renameDialog = (title: string) =>
      Dialog(h, {
        key: "rename",
        props: { open: model.dialog._tag === "Renaming" },
        onEmit: {
          RequestedOpen: () => ArtifactMessage.OpenedRename(),
          RequestedClose: () => ArtifactMessage.ClosedDialog(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          h.div(
            Button(h, { variant: "outline", size: "sm", element: dialog.trigger(h.button) }).children("Rename"),
            dialog.portal(h.div)?.children(
              DialogBackdrop(h, dialog),
              DialogViewport(h, dialog).children(
                DialogPopup(h, dialog).children(
                  DialogHeader(h).children(
                    DialogTitle(h, dialog).children("Rename artifact"),
                    DialogDescription(h, dialog).children(`Currently “${title}”.`),
                  ),
                  h.form
                    .class("flex flex-col gap-4")
                    .on("submit", ArtifactMessage.SubmittedRename())
                    .children(
                      Input(h, {
                        props: { value: model.dialog._tag === "Renaming" ? model.dialog.draft : "" },
                        onUpdate: ({ value }) => ArtifactMessage.UpdatedDraft({ draft: value }),
                      }).attrs({ "aria-label": "Title", maxlength: "200", required: "" }),
                      DialogFooter(h).children(
                        Button(h, { variant: "outline", element: dialog.close(h.button) }).children("Cancel"),
                        Button(h, { props: { type: "submit" } }).children("Save"),
                      ),
                    ),
                  DialogCloseIcon(h, dialog),
                ),
              ),
            ),
          ),
      })

    const deleteDialog = (title: string) =>
      Dialog(h, {
        key: "delete",
        props: { open: model.dialog._tag === "ConfirmingDelete" },
        onEmit: {
          RequestedOpen: () => ArtifactMessage.OpenedDelete(),
          RequestedClose: () => ArtifactMessage.ClosedDialog(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          h.div(
            Button(h, {
              variant: "ghost",
              size: "sm",
              class: "text-destructive",
              element: dialog.trigger(h.button),
            }).children("Delete"),
            dialog.portal(h.div)?.children(
              DialogBackdrop(h, dialog),
              DialogViewport(h, dialog).children(
                DialogPopup(h, dialog).children(
                  DialogHeader(h).children(
                    DialogTitle(h, dialog).children("Delete this artifact?"),
                    DialogDescription(h, dialog).children(
                      `“${title}” and all of its versions will be deleted. Share links stop working. This can't be undone.`,
                    ),
                  ),
                  DialogFooter(h).children(
                    Button(h, { variant: "outline", element: dialog.close(h.button) }).children("Cancel"),
                    Button(h, {
                      variant: "destructive",
                      loading: h.isRunning(RemoveArtifact),
                      onPress: ArtifactMessage.ConfirmedDelete(),
                    }).children("Delete artifact"),
                  ),
                  DialogCloseIcon(h, dialog),
                ),
              ),
            ),
          ),
      })

    const page = (view: ArtifactView, waiting: boolean) => {
      const { artifact } = view
      const shown = view.versions.find((v) => v.version === view.content.version)
      const shared = artifact.visibility === "link"
      const url = shareUrl(location.origin, artifact.id)
      const live = isLinkLive(view.content.expiresAt, now)
      return h.div.class("flex flex-col gap-4").children(
        h.div
          .class("flex flex-col gap-2")
          .children(
            h.a
              .attr("href", AppRoute.Artifacts.href())
              .class("self-start text-xs text-muted-foreground hover:text-foreground")
              .children("← Artifacts"),
            h.div
              .class("flex flex-wrap items-start justify-between gap-3")
              .children(
                h.div
                  .class("flex min-w-0 flex-col gap-1.5")
                  .children(
                    h.h1.class("text-lg font-semibold break-words").children(artifact.title),
                    h.div
                      .class("flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground")
                      .children(
                        Badge(h).children(kindLabel(artifact.kind)),
                        h.span(
                          [
                            `v${view.content.version} of ${artifact.latestVersion}`,
                            shown && formatBytes(shown.sizeBytes),
                            shown?.source,
                            `updated ${formatRelative(artifact.updatedAt, now)}`,
                          ]
                            .filter(Boolean)
                            .join(" · "),
                        ),
                      ),
                  ),
                h.div
                  .class("flex items-center gap-1")
                  .children(renameDialog(artifact.title), deleteDialog(artifact.title)),
              ),
          ),
        Card(h, { class: "flex flex-col gap-3 p-3 sm:flex-row sm:flex-wrap sm:items-center" }).children(
          versionPicker(view),
          SwitchLabel(h, { class: "gap-2 text-[13px]" }).children(
            Switch(h, {
              props: { checked: shared, disabled: h.isRunning(UpdateArtifact) },
              onToggle: ({ checked }) => ArtifactMessage.ToggledVisibility({ shared: checked }),
            }),
            "Share by link",
          ),
          h.div.class("flex min-w-0 flex-1 items-center gap-2").children(
            shared
              ? Input(h, { props: { value: url } })
                  .attrs({ "aria-label": "Share link", readonly: "" })
                  .class("font-mono text-xs")
              : h.p.class("flex-1 text-xs text-muted-foreground").children("Private. Only you can see it."),
            Button(h, {
              variant: "outline",
              size: "sm",
              props: { disabled: !shared },
              onPress: ArtifactMessage.ClickedCopyLink(),
            }).children("Copy link"),
          ),
          h.div.class("flex items-center gap-1").children(
            Button(h, { variant: "ghost", size: "sm", onPress: ArtifactMessage.ClickedReload() }).children("Reload"),
            live &&
              h.a
                .attrs({ href: view.content.url, target: "_blank", rel: "noopener noreferrer" })
                .class(buttonVariants({ variant: "ghost", size: "sm" }))
                .children("Open ↗"),
          ),
        ),
        h.div.class(cn("flex h-[calc(100dvh-17rem)] transition-opacity", waiting && "opacity-60")).children(
          live
            ? ContentFrame(h, {
                key: `${view.content.version}:${model.frameReloads}`,
                props: { initialUrl: view.content.url, title: artifact.title },
              })
            : refreshingLink(h),
        ),
      )
    }

    return AsyncResult.match(h.queries.view, {
      onInitial: () => h.p.attr("role", "status").class("text-muted-foreground").children("Loading artifact…"),
      onFailure: (failure) =>
        h.div.class("flex flex-col items-start gap-3").children(
          h.p.attr("role", "alert").children(failureText(failure, "Couldn't load this artifact.")),
          h.a
            .attr("href", AppRoute.Artifacts.href())
            .class(buttonVariants({ variant: "outline" }))
            .children("Back to artifacts"),
        ),
      onSuccess: ({ value, waiting }) => page(value, waiting),
    })
  },
})

export const ArtifactPage = ArtifactPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(queriesLayer, UpdateArtifact.layer, RemoveArtifact.layer).pipe(Layer.provide(Services)),
  ),
)
