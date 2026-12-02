import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"
import { UserId } from "./User.id.ts"

/** Who is asking. Travels with a command to its aggregate and with a read to `validate`. */
export class CurrentActor extends Domain.RequestContext<CurrentActor>()(
  "Artifacts/CurrentActor",
  Schema.Struct({ userId: UserId }),
) {}
