import * as Domain from "@alchemy.run/domain"
import { Session } from "../Session.middleware.ts"
import { ArtifactId } from "./Artifact.id.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"
import { Title } from "./Content.ts"

export class ArtifactRenamed extends Domain.Event("ArtifactRenamed", { title: Title }) {}

export class RenameArtifact extends Domain.Command(
  "RenameArtifact",
  {
    target: ArtifactId,
    middleware: [Session],
    input: { title: Title },
    events: [ArtifactRenamed],
    rejects: [ArtifactNotFound],
  },
  { description: "Change the title of an artifact you own." },
) {}
