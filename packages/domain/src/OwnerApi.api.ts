import * as Domain from "@alchemy.run/domain"
import { Artifacts } from "./Artifacts.model.ts"

/** What a signed-in user or an API key may do with their own artifacts. */
export class OwnerApi extends Domain.Api(
  "OwnerApi",
  {
    model: Artifacts,
    commands: ["CreateArtifact", "PublishVersion", "RenameArtifact", "ChangeVisibility", "DeleteArtifact"],
    views: ["ArtifactDetail"],
    queries: ["MyArtifacts"],
  },
  { description: "Publish, version, share and list your artifacts." },
) {}
