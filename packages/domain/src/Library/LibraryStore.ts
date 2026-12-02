import type * as Domain from "@alchemy.run/domain"
import type { RuntimeContext } from "alchemy"
import { Context, Effect, Layer, Schema } from "effect"
import { ArtifactId } from "../Artifact/Artifact.id.ts"
import { ArtifactHead } from "../Artifact/ArtifactDetail.view.ts"
import type { UserId } from "../User.id.ts"

/** One artifact in its owner's library, as the store keeps it and the list returns it. */
export const LibraryRow = Schema.Struct({ id: ArtifactId, ...ArtifactHead.fields })
export type LibraryRow = typeof LibraryRow.Type

/** A change to one row. `seq` is the event's place in its artifact's stream: a store applies it once. */
export type LibraryChange =
  | { readonly _tag: "Put"; readonly seq: number; readonly row: LibraryRow }
  | {
      readonly _tag: "Patch"
      readonly seq: number
      readonly id: ArtifactId
      readonly at: number
      readonly set: Partial<Pick<LibraryRow, "title" | "visibility" | "latestVersion">>
    }
  | { readonly _tag: "Remove"; readonly seq: number; readonly id: ArtifactId }

/**
 * Where the library lives: D1 on the server, memory in stories.
 *
 * @effect-expect-leaking RuntimeContext a binding resolves per call, in whichever Durable Object or Worker runs it
 */
export class LibraryStore extends Context.Service<
  LibraryStore,
  {
    readonly apply: (changes: ReadonlyArray<LibraryChange>) => Effect.Effect<void, never, RuntimeContext>
    /** One page of the owner's artifacts, most recently updated first; the cursor is "<updatedAt>:<id>". */
    readonly ownedBy: (
      ownerId: UserId,
      page: Domain.Query.PageRequest,
    ) => Effect.Effect<Domain.Query.Page<LibraryRow>, never, RuntimeContext>
  }
>()("Artifacts/LibraryStore") {}

const cursorOf = (row: LibraryRow) => `${row.updatedAt}:${row.id}`
const parseCursor = (cursor: string) => {
  const split = cursor.indexOf(":")
  return { updatedAt: Number(cursor.slice(0, split)), id: cursor.slice(split + 1) }
}
const newestFirst = (a: LibraryRow, b: LibraryRow) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1)

export const MemoryLibraryStore = Layer.sync(LibraryStore, () => {
  const rows = new Map<ArtifactId, { readonly row: LibraryRow; readonly seq: number }>()
  return {
    apply: (changes) =>
      Effect.sync(() => {
        for (const change of changes) {
          if (change._tag === "Put") {
            if (!rows.has(change.row.id)) rows.set(change.row.id, { row: change.row, seq: change.seq })
            continue
          }
          const current = rows.get(change.id)
          if (current === undefined || current.seq >= change.seq) continue
          if (change._tag === "Remove") rows.delete(change.id)
          else rows.set(change.id, { row: { ...current.row, ...change.set, updatedAt: change.at }, seq: change.seq })
        }
      }),
    ownedBy: (ownerId, { after, take }) =>
      Effect.sync(() => {
        const from = after === undefined ? undefined : parseCursor(after)
        const owned = [...rows.values()]
          .map(({ row }) => row)
          .filter((row) => row.ownerId === ownerId)
          .filter(
            (row) =>
              from === undefined ||
              row.updatedAt < from.updatedAt ||
              (row.updatedAt === from.updatedAt && row.id > from.id),
          )
          .sort(newestFirst)
        const entries = owned.slice(0, take)
        const last = entries.at(-1)
        return { entries, cursor: owned.length > take && last !== undefined ? cursorOf(last) : null }
      }),
  }
})
