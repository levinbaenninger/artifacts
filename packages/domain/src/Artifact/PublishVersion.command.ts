import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { Session } from "../Session.middleware.ts"
import { ArtifactId } from "./Artifact.id.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"
import { Blob, Source, Title, Version } from "./Content.ts"
import { ContentTooLarge } from "./ContentTooLarge.rejection.ts"
import { ArtifactRenamed } from "./RenameArtifact.command.ts"

export class VersionPublished extends Domain.Event("VersionPublished", {
  version: Version,
  ...Blob,
  source: Schema.NullOr(Source),
}) {}

/** Add a version whose bytes are already stored under `sha256`. May rename in the same decision. */
export class PublishVersion extends Domain.Command(
  "PublishVersion",
  {
    target: ArtifactId,
    middleware: [Session],
    input: { ...Blob, source: Schema.NullOr(Source), title: Schema.NullOr(Title) },
    events: [VersionPublished, ArtifactRenamed],
    rejects: [ArtifactNotFound, ContentTooLarge],
    reply: { version: Version },
  },
  { description: "Publish a new version of an artifact you own. Upload the content first; pass its sha256 and size." },
) {}
