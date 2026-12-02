import * as Domain from "@alchemy.run/domain"
import { ArtifactId } from "./Artifact.id.ts"

/** Never created, deleted, or not the caller's: one answer, so an id never reveals that it exists. */
export class ArtifactNotFound extends Domain.Rejection(
  "ArtifactNotFound",
  { id: ArtifactId },
  { httpApiStatus: 404 },
) {}
