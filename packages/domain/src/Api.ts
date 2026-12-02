import { Context, Schema } from "effect"
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
} from "effect/http-api"

export const ArtifactId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{16}$/)).pipe(Schema.brand("ArtifactId"))
export type ArtifactId = typeof ArtifactId.Type
export const UserId = Schema.String.check(Schema.isMinLength(1)).pipe(Schema.brand("UserId"))
export type UserId = typeof UserId.Type
export const Version = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("Version"))
export type Version = typeof Version.Type
export const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)).pipe(Schema.brand("Sha256"))
export type Sha256 = typeof Sha256.Type
export const Kind = Schema.Literals(["html", "markdown"])
export type Kind = typeof Kind.Type
export const Visibility = Schema.Literals(["private", "link"])
export type Visibility = typeof Visibility.Type

/** Cap on `content`: UTF-16 length in the schema (400), UTF-8 bytes in the handler (413). */
export const MAX_CONTENT_BYTES = 5 * 1024 * 1024
export const Content = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CONTENT_BYTES))
export const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))
export const Source = Schema.String.check(Schema.isMaxLength(64)) // free text: "claude-code", "codex", ...
const EpochMillis = Schema.Int

export class Artifact extends Schema.Class<Artifact>("Artifact")({
  id: ArtifactId,
  ownerId: UserId,
  title: Title,
  kind: Kind,
  visibility: Visibility,
  latestVersion: Version,
  createdAt: EpochMillis,
  updatedAt: EpochMillis,
}) {}
export class ArtifactVersion extends Schema.Class<ArtifactVersion>("ArtifactVersion")({
  version: Version,
  sha256: Sha256,
  sizeBytes: Schema.Int,
  source: Schema.NullOr(Source),
  createdAt: EpochMillis,
}) {}
/** Signed, short-lived URL on the content origin. Never store it; re-fetch the view. */
export class ContentLink extends Schema.Class<ContentLink>("ContentLink")({
  version: Version,
  url: Schema.String,
  expiresAt: EpochMillis,
}) {}
export class ArtifactView extends Schema.Class<ArtifactView>("ArtifactView")({
  artifact: Artifact,
  versions: Schema.Array(ArtifactVersion) /* newest first */,
  content: ContentLink,
}) {}
/** What an anonymous holder of a share link sees: no ownerId, no history. */
export class ShareView extends Schema.Class<ShareView>("ShareView")({
  id: ArtifactId,
  title: Title,
  kind: Kind,
  latestVersion: Version,
  updatedAt: EpochMillis,
  content: ContentLink,
}) {}
export class Me extends Schema.Class<Me>("Me")({
  id: UserId,
  email: Schema.String,
  name: Schema.String,
  via: Schema.Literals(["session", "apiKey"]),
}) {}
/** Public, so the SPA can render the right sign-in form. */
export class AppConfig extends Schema.Class<AppConfig>("AppConfig")({
  authMethods: Schema.Array(Schema.Literals(["password", "github"])),
  signUpOpen: Schema.Boolean,
}) {}

export const CreateArtifact = Schema.Struct({
  title: Title,
  kind: Kind,
  content: Content,
  visibility: Schema.optionalKey(Visibility), // default "private"
  source: Schema.optionalKey(Source),
})
export const PublishVersion = Schema.Struct({
  content: Content,
  title: Schema.optionalKey(Title),
  source: Schema.optionalKey(Source),
})
export const UpdateArtifact = Schema.Struct({
  title: Schema.optionalKey(Title),
  visibility: Schema.optionalKey(Visibility),
})
const VersionQuery = Schema.Struct({
  version: Schema.optionalKey(Schema.NumberFromString.pipe(Schema.decodeTo(Version))),
})

export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  { message: Schema.String },
  { httpApiStatus: 401 },
) {}
/** Also returned when the artifact exists but the caller may not see it. */
export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()(
  "ArtifactNotFound",
  { id: ArtifactId },
  { httpApiStatus: 404 },
) {}
export class VersionNotFound extends Schema.TaggedError<VersionNotFound>()(
  "VersionNotFound",
  { id: ArtifactId, version: Version },
  { httpApiStatus: 404 },
) {}
export class PublishConflict extends Schema.TaggedError<PublishConflict>()(
  "PublishConflict",
  { id: ArtifactId },
  { httpApiStatus: 409 },
) {}
export class ContentTooLarge extends Schema.TaggedError<ContentTooLarge>()(
  "ContentTooLarge",
  { maxBytes: Schema.Int, actualBytes: Schema.Int },
  { httpApiStatus: 413 },
) {}

export class CurrentUser extends Context.Service<
  CurrentUser,
  {
    readonly id: UserId
    readonly email: string
    readonly name: string
    readonly via: "session" | "apiKey"
  }
>()("artifacts/CurrentUser") {}

/** One scheme. `Bearer art_…` is an API key; anything else (cookie, session bearer, nothing) goes to getSession. [S5] */
export class Authentication extends HttpApiMiddleware.Service<
  Authentication,
  { provides: CurrentUser; requires: never }
>()("artifacts/Authentication", { security: { bearer: HttpApiSecurity.bearer }, error: Unauthorized }) {}

const idParam = { id: ArtifactId }

export class AccountGroup extends HttpApiGroup.make("account")
  .add(HttpApiEndpoint.get("me", "/me", { success: Me }))
  .middleware(Authentication) {}

/** Owner-only. A non-owner gets ArtifactNotFound, whatever the visibility. */
export class ArtifactsGroup extends HttpApiGroup.make("artifacts")
  .add(
    HttpApiEndpoint.get("list", "/artifacts", { success: Schema.Array(Artifact) }), // newest first, max 200
    HttpApiEndpoint.post("create", "/artifacts", {
      payload: CreateArtifact,
      success: ArtifactView.pipe(HttpApiSchema.status(201)),
      error: ContentTooLarge,
    }),
    HttpApiEndpoint.get("get", "/artifacts/:id", {
      params: idParam,
      query: VersionQuery,
      success: ArtifactView,
      error: [ArtifactNotFound, VersionNotFound],
    }),
    HttpApiEndpoint.post("publishVersion", "/artifacts/:id/versions", {
      params: idParam,
      payload: PublishVersion,
      success: ArtifactView.pipe(HttpApiSchema.status(201)),
      error: [ArtifactNotFound, ContentTooLarge, PublishConflict],
    }),
    HttpApiEndpoint.patch("update", "/artifacts/:id", {
      params: idParam,
      payload: UpdateArtifact,
      success: ArtifactView,
      error: ArtifactNotFound,
    }),
    HttpApiEndpoint.delete("remove", "/artifacts/:id", {
      params: idParam,
      success: HttpApiSchema.NoContent,
      error: ArtifactNotFound,
    }),
  )
  .middleware(Authentication) {}

/** No auth. Answers only for visibility "link"; everything else is ArtifactNotFound. */
export class ShareGroup extends HttpApiGroup.make("share").add(
  HttpApiEndpoint.get("get", "/share/:id", {
    params: idParam,
    query: VersionQuery,
    success: ShareView,
    error: [ArtifactNotFound, VersionNotFound],
  }),
) {}
/** No auth. */
export class MetaGroup extends HttpApiGroup.make("meta").add(
  HttpApiEndpoint.get("config", "/config", { success: AppConfig }),
) {}

export class Api extends HttpApi.make("artifacts")
  .add(AccountGroup, ArtifactsGroup, ShareGroup, MetaGroup)
  .prefix("/api") {}
