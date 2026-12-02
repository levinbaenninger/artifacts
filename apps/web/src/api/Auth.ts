import { apiKeyClient } from "@better-auth/api-key/client"
import { createAuthClient } from "better-auth/client"
import { Context, Effect, Layer, Redacted, Schema } from "effect"

export class AuthFailed extends Schema.TaggedError<AuthFailed, { readonly brand: unique symbol }>()("AuthFailed", {
  message: Schema.String,
}) {}

export class ApiKeySummary extends Schema.Class<ApiKeySummary, { readonly brand: unique symbol }>("ApiKeySummary")({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  start: Schema.NullOr(Schema.String),
  /** Epoch millis. */
  createdAt: Schema.Finite,
}) {}

// better-fetch revives ISO date strings into `Date`s before we see the body.
const ApiKeyList = Schema.Struct({
  apiKeys: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.NullOr(Schema.String),
      start: Schema.NullOr(Schema.String),
      createdAt: Schema.Union([Schema.Date, Schema.String]),
    }),
  ),
})
const CreatedKey = Schema.Struct({ id: Schema.String, key: Schema.String })

export interface Credentials {
  readonly email: string
  readonly password: Redacted.Redacted<string>
}

/** Better Auth, reached through its own `/api/auth/*` routes. */
export class Auth extends Context.Service<
  Auth,
  {
    signIn(credentials: Credentials): Effect.Effect<void, AuthFailed>
    /** A deployed preview also needs the invite code, sent as the `x-invite-code` header. */
    signUp(
      credentials: Credentials & { readonly name: string; readonly inviteCode: string },
    ): Effect.Effect<void, AuthFailed>
    /** Navigates away to GitHub; the callback lands on `callbackURL`. */
    signInWithGithub(callbackURL: string): Effect.Effect<void, AuthFailed>
    readonly signOut: Effect.Effect<void, AuthFailed>
    readonly listApiKeys: Effect.Effect<ReadonlyArray<ApiKeySummary>, AuthFailed>
    createApiKey(
      name: string,
    ): Effect.Effect<{ readonly id: string; readonly key: Redacted.Redacted<string> }, AuthFailed>
    revokeApiKey(id: string): Effect.Effect<void, AuthFailed>
  }
>()("web/Auth") {
  static readonly layer = Layer.sync(Auth, () => {
    const client = createAuthClient({ basePath: "/api/auth", plugins: [apiKeyClient()] })

    type Reply = { readonly data: unknown; readonly error: { readonly message?: string | undefined } | null }
    const call = (run: () => Promise<Reply>): Effect.Effect<unknown, AuthFailed> =>
      Effect.tryPromise({
        try: run,
        catch: (cause) => new AuthFailed({ message: cause instanceof Error ? cause.message : String(cause) }),
      }).pipe(
        Effect.flatMap(({ data, error }) =>
          error === null
            ? Effect.succeed(data)
            : Effect.fail(new AuthFailed({ message: error.message ?? "Request failed" })),
        ),
      )
    const decode =
      <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
      (data: unknown) =>
        Schema.decodeUnknownEffect(schema)(data).pipe(
          Effect.mapError(() => new AuthFailed({ message: "Unexpected response from the auth server" })),
        )

    return Auth.of({
      signIn: ({ email, password }) =>
        Effect.asVoid(call(() => client.signIn.email({ email, password: Redacted.value(password) }))),
      signUp: ({ name, email, password, inviteCode }) =>
        Effect.asVoid(
          call(() =>
            client.signUp.email(
              { name, email, password: Redacted.value(password) },
              inviteCode.trim() === "" ? {} : { headers: { "x-invite-code": inviteCode.trim() } },
            ),
          ),
        ),
      signInWithGithub: (callbackURL) =>
        Effect.asVoid(call(() => client.signIn.social({ provider: "github", callbackURL }))),
      signOut: Effect.asVoid(call(() => client.signOut())),
      listApiKeys: call(() => client.apiKey.list()).pipe(
        Effect.flatMap(decode(ApiKeyList)),
        Effect.map(({ apiKeys }) =>
          apiKeys.map((key) => new ApiKeySummary({ ...key, createdAt: new Date(key.createdAt).getTime() })),
        ),
      ),
      createApiKey: (name) =>
        call(() => client.apiKey.create({ name })).pipe(
          Effect.flatMap(decode(CreatedKey)),
          Effect.map(({ id, key }) => ({ id, key: Redacted.make(key) })),
        ),
      revokeApiKey: (keyId) => Effect.asVoid(call(() => client.apiKey.delete({ keyId }))),
    })
  })
}
