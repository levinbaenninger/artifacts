import * as Domain from "@alchemy.run/domain"
import { Artifacts } from "./Artifacts.model.ts"

/** What anyone holding a share link may read. No middleware: the view judges each read. */
export class ShareApi extends Domain.Api(
  "ShareApi",
  { model: Artifacts, commands: [], views: ["SharedArtifact"], queries: [] },
  { description: "Read an artifact its owner shares by link." },
) {}
