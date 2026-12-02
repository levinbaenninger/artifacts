import * as Domain from "@alchemy.run/domain"
import { Session } from "../Session.middleware.ts"
import { ArtifactId } from "./Artifact.id.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"
import { Visibility } from "./Content.ts"

export class VisibilityChanged extends Domain.Event("VisibilityChanged", { visibility: Visibility }) {}

export class ChangeVisibility extends Domain.Command(
  "ChangeVisibility",
  {
    target: ArtifactId,
    middleware: [Session],
    input: { visibility: Visibility },
    events: [VisibilityChanged],
    rejects: [ArtifactNotFound],
  },
  { description: 'Make an artifact you own private, or readable by anyone with its link ("link").' },
) {}
