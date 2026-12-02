import * as Domain from "@alchemy.run/domain"
import { Effect } from "effect"
import { CurrentActor } from "../CurrentActor.context.ts"
import { Session } from "../Session.middleware.ts"
import { Library } from "./Library.projection.ts"
import { LibraryRow, LibraryStore } from "./LibraryStore.ts"

/** The caller's own artifacts, most recently updated first. It takes no owner, so nobody lists another's. */
export class MyArtifacts extends Domain.Query(
  "MyArtifacts",
  { success: LibraryRow, paged: true, waitsFor: [Library], middleware: [Session] },
  { description: "List your artifacts, most recently updated first." },
) {}

export const MyArtifactsLive = MyArtifacts.toLayer(
  Effect.gen(function* () {
    const store = yield* LibraryStore
    return Effect.fn(function* (_input, page) {
      return yield* store.ownedBy((yield* CurrentActor).userId, page)
    })
  }),
  { take: { default: 50, max: 200 } },
)
