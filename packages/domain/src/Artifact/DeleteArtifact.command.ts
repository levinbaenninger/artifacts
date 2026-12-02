import * as Domain from "@alchemy.run/domain"
import { Session } from "../Session.middleware.ts"
import { ArtifactId } from "./Artifact.id.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"

export class ArtifactDeleted extends Domain.Event("ArtifactDeleted", {}) {}

export class DeleteArtifact extends Domain.Command(
  "DeleteArtifact",
  { target: ArtifactId, middleware: [Session], events: [ArtifactDeleted], rejects: [ArtifactNotFound] },
  { description: "Delete an artifact you own, with every version." },
) {}
