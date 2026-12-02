import { Effect, Layer, Option, Redacted, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Command, Component, Head, Router, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Button } from "#ui/button"
import { Input } from "#ui/input"
import { Card } from "#ui/surface"
import { safeNext } from "#lib/present"
import { Auth } from "../api/Auth.ts"
import { GetConfig, queriesLayer, SessionTag } from "../queries.ts"
import { AppRoute } from "../routes.ts"
import { Services } from "../services.ts"

const Mode = Schema.Literals(["signIn", "signUp"])

const SignInMessage = UiSchema.TaggedEnum({
  UpdatedName: { name: Schema.String },
  UpdatedEmail: { email: Schema.String },
  UpdatedPassword: { password: Schema.Redacted(Schema.String) },
  UpdatedInvite: { invite: Schema.String },
  SwitchedMode: { mode: Mode },
  SubmittedForm: {},
  ClickedGithub: {},
  SucceededSignIn: {},
  FailedSignIn: { message: Schema.String },
})

class SignIn extends Command.Service<SignIn>()("web/SignIn", {
  args: {
    mode: Mode,
    name: Schema.String,
    email: Schema.String,
    password: Schema.Redacted(Schema.String),
    inviteCode: Schema.String,
  },
  success: SignInMessage,
  invalidates: () => [SessionTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* Auth
      return ({ mode, name, email, password, inviteCode }) =>
        (mode === "signIn"
          ? auth.signIn({ email, password })
          : auth.signUp({ name, email, password, inviteCode })
        ).pipe(
          Effect.match({
            onSuccess: () => SignInMessage.SucceededSignIn(),
            onFailure: ({ message }) => SignInMessage.FailedSignIn({ message }),
          }),
        )
    }),
  )
}

class SignInWithGithub extends Command.Service<SignInWithGithub>()("web/SignInWithGithub", {
  args: { callbackURL: Schema.String },
  success: SignInMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const auth = yield* Auth
      // Success navigates the whole page away, so only a failure has anything to say.
      return ({ callbackURL }) =>
        auth.signInWithGithub(callbackURL).pipe(
          Effect.match({
            onSuccess: () => SignInMessage.SucceededSignIn(),
            onFailure: ({ message }) => SignInMessage.FailedSignIn({ message }),
          }),
        )
    }),
  )
}

const SignInPageNoDeps = Html.component({
  name: "SignInPage",
  props: Schema.Struct({ next: Schema.optional(Schema.String), invite: Schema.optional(Schema.String) }),
  model: Schema.Struct({
    mode: Mode,
    name: Schema.String,
    email: Schema.String,
    password: Schema.Redacted(Schema.String),
    invite: Schema.String,
    error: Schema.NullOr(Schema.String),
  }),
  message: SignInMessage,
  queries: { config: { query: GetConfig, args: () => ({}) } },
}).make({
  // An invite link (`/sign-in?invite=<code>`) is for someone without an account yet.
  init: ($) => ({
    mode: $.props.invite === undefined ? ("signIn" as const) : ("signUp" as const),
    name: "",
    email: "",
    password: Redacted.make(""),
    invite: $.props.invite ?? "",
    error: null,
  }),
  update: {
    UpdatedName: ($, { name }) => $.evolve({ name }),
    UpdatedEmail: ($, { email }) => $.evolve({ email }),
    UpdatedPassword: ($, { password }) => $.evolve({ password }),
    UpdatedInvite: ($, { invite }) => $.evolve({ invite }),
    SwitchedMode: ($, { mode }) => $.evolve({ mode, error: null }),
    SubmittedForm: ($) =>
      $.evolve({ error: null }).run(
        SignIn.make({
          mode: $.model.mode,
          name: $.model.name,
          email: $.model.email,
          password: $.model.password,
          inviteCode: $.model.invite,
        }),
      ),
    ClickedGithub: ($) =>
      $.evolve({ error: null }).run(
        SignInWithGithub.make({ callbackURL: `${location.origin}${safeNext($.props.next)}` }),
      ),
    SucceededSignIn: ($) =>
      $.evolve({ password: Redacted.make("") }).run(
        Router.replace(
          AppRoute,
          Option.getOrElse(AppRoute.parse(safeNext($.props.next)), () => AppRoute.Artifacts()),
        ).pipe(Command.asNoop),
      ),
    FailedSignIn: ($, { message }) => $.evolve({ error: message }),
  },
  head: ({ model }) => [Head.title(model.mode === "signIn" ? "Sign in" : "Create account")],
  view: (h, model) => {
    const busy = h.isRunning(SignIn) || h.isRunning(SignInWithGithub)
    const signingUp = model.mode === "signUp"
    const field = () => h.label.class("flex flex-col gap-1.5 text-[13px] font-medium")

    const passwordForm = (signUpOpen: boolean) =>
      h.form
        .attr("aria-label", signingUp ? "Create account" : "Sign in")
        .class("flex flex-col gap-4")
        .on("submit", SignInMessage.SubmittedForm())
        .children(
          signingUp &&
            field().children(
              "Name",
              Input(h, {
                props: { value: model.name },
                onUpdate: ({ value }) => SignInMessage.UpdatedName({ name: value }),
              }).attrs({ name: "name", autocomplete: "name", required: "" }),
            ),
          field().children(
            "Email",
            Input(h, {
              props: { value: model.email },
              onUpdate: ({ value }) => SignInMessage.UpdatedEmail({ email: value }),
            }).attrs({ name: "email", type: "email", autocomplete: "email", required: "" }),
          ),
          field().children(
            "Password",
            Input(h, {
              props: { value: Redacted.value(model.password) },
              onUpdate: ({ value }) => SignInMessage.UpdatedPassword({ password: Redacted.make(value) }),
            }).attrs({
              name: "password",
              type: "password",
              autocomplete: signingUp ? "new-password" : "current-password",
              required: "",
              minlength: signingUp ? "8" : undefined,
            }),
          ),
          signingUp &&
            field().children(
              h.span.children("Invite code ", h.span.class("font-normal text-muted-foreground").children("(optional)")),
              Input(h, {
                props: { value: model.invite },
                onUpdate: ({ value }) => SignInMessage.UpdatedInvite({ invite: value }),
              }).attrs({ name: "invite", autocomplete: "off" }),
            ),
          Button(h, { loading: busy, class: "w-full", size: "lg", props: { type: "submit" } }).children(
            signingUp ? "Create account" : "Sign in",
          ),
          signUpOpen &&
            h.p.class("text-center text-[13px] text-muted-foreground").children(
              signingUp ? "Already have an account? " : "New here? ",
              Button(h, {
                variant: "link",
                onPress: SignInMessage.SwitchedMode({ mode: signingUp ? "signIn" : "signUp" }),
              }).children(signingUp ? "Sign in" : "Create an account"),
            ),
        )

    return h.main.class("flex min-h-dvh items-center justify-center px-4 py-12").children(
      Card(h, { class: "w-full max-w-sm p-6 sm:p-8" }).children(
        h.div
          .class("mb-6 flex flex-col gap-1")
          .children(
            h.p.class("font-mono text-xs tracking-wide text-muted-foreground").children("artifacts"),
            h.h1.class("text-xl font-semibold").children(signingUp ? "Create your account" : "Sign in"),
          ),
        AsyncResult.match(h.queries.config, {
          onInitial: () => h.p.class("text-muted-foreground").attr("role", "status").children("Loading…"),
          onFailure: () => h.p.attr("role", "alert").children("Couldn't reach the server. Reload to try again."),
          onSuccess: ({ value: config }) =>
            h.div.class("flex flex-col gap-4").children(
              config.authMethods.includes("github") &&
                Button(h, {
                  variant: config.authMethods.includes("password") ? "outline" : "default",
                  size: "lg",
                  class: "w-full",
                  loading: busy,
                  onPress: SignInMessage.ClickedGithub(),
                }).children("Continue with GitHub"),
              config.authMethods.includes("password") && passwordForm(config.signUpOpen),
              !config.signUpOpen &&
                h.p.class("text-center text-xs text-muted-foreground").children("Sign-up is invite only."),
            ),
        }),
        model.error !== null &&
          h.p
            .attr("role", "alert")
            .class(
              "mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[13px] text-destructive",
            )
            .children(model.error),
      ),
    )
  },
})

export const SignInPage = SignInPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(queriesLayer, SignIn.layer, SignInWithGithub.layer).pipe(Layer.provide(Services))),
)
