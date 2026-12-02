import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"

/** What to tell the user about a failed query: the known tagged errors get their own sentence. */
export const failureText = (
  failure: AsyncResult.Failure<unknown, { readonly _tag: string }>,
  fallback: string,
): string =>
  Option.match(AsyncResult.error(failure), {
    onNone: () => fallback,
    onSome: (error) => {
      switch (error._tag) {
        case "Unauthorized":
          return "Your session ended. Sign in again."
        case "ArtifactNotFound":
          return "This artifact doesn't exist, or it isn't shared."
        case "VersionNotFound":
          return "This version doesn't exist."
        default:
          return fallback
      }
    },
  })
