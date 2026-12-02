import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { Session } from "../Session.middleware.ts"
import { UserId } from "../User.id.ts"
import { ArtifactId } from "./Artifact.id.ts"
import { Blob, Kind, Source, Title, Version, Visibility } from "./Content.ts"
import { ContentTooLarge } from "./ContentTooLarge.rejection.ts"
import { VersionPublished } from "./PublishVersion.command.ts"

export class ArtifactCreated extends Domain.Event("ArtifactCreated", {
  ownerId: UserId,
  title: Title,
  kind: Kind,
  visibility: Visibility,
}) {}

/** The id is taken: the caller reused one, or a random id collided. Pick another. */
export class ArtifactAlreadyExists extends Domain.Rejection("ArtifactAlreadyExists", { id: ArtifactId }) {}

/** Create an artifact with its first version. The caller mints the id; the bytes are already stored. */
export class CreateArtifact extends Domain.Command(
  "CreateArtifact",
  {
    target: ArtifactId,
    middleware: [Session],
    input: { title: Title, kind: Kind, visibility: Visibility, ...Blob, source: Schema.NullOr(Source) },
    events: [ArtifactCreated, VersionPublished],
    rejects: [ArtifactAlreadyExists, ContentTooLarge],
    reply: { version: Version },
  },
  { description: "Create an artifact owned by the caller, with its first version." },
) {}
