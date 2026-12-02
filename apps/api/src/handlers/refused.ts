import * as Http from "@artifacts/domain"
import { Effect } from "effect"

/** The model refuses with one answer, `ArtifactNotFound`, which is the contract's 404. Anything else is a defect. */
export const refused =
  (id: Http.ArtifactId) =>
  <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.catch(effect, (error) =>
      error._tag === "ArtifactNotFound" ? Effect.fail(new Http.ArtifactNotFound({ id })) : Effect.die(error),
    )
