import { type LibraryRow as Row, LibraryRow, LibraryStore } from "@artifacts/domain/Library/LibraryStore"
import { and, asc, desc, eq, gt, lt, or } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"
import { Effect, Layer, Schema } from "effect"
import { artifact } from "./db/schema.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(LibraryRow))

const columns = {
  id: artifact.id,
  ownerId: artifact.ownerId,
  title: artifact.title,
  kind: artifact.kind,
  visibility: artifact.visibility,
  latestVersion: artifact.latestVersion,
  createdAt: artifact.createdAt,
  updatedAt: artifact.updatedAt,
}

/** Keyset cursor, newest first: "<updatedAt>:<id>". */
const cursorOf = (row: Row) => `${row.updatedAt}:${row.id}`
const parseCursor = (cursor: string) => {
  const split = cursor.indexOf(":")
  return { updatedAt: Number(cursor.slice(0, split)), id: cursor.slice(split + 1) }
}

/** The library in D1's `artifact` table. Each row keeps the `seq` it last applied, so a change applies once. */
export const D1LibraryStore = Layer.effect(
  LibraryStore,
  Effect.map(RuntimeEnv, (env) =>
    LibraryStore.of({
      apply: (changes) =>
        Effect.promise(async () => {
          const db = drizzle(env().DB)
          const statements = changes.map((change) => {
            switch (change._tag) {
              case "Put":
                return db
                  .insert(artifact)
                  .values({ ...change.row, lastSeq: change.seq })
                  .onConflictDoNothing()
              case "Patch":
                return db
                  .update(artifact)
                  .set({ ...change.set, updatedAt: change.at, lastSeq: change.seq })
                  .where(and(eq(artifact.id, change.id), lt(artifact.lastSeq, change.seq)))
              case "Remove":
                return db.delete(artifact).where(and(eq(artifact.id, change.id), lt(artifact.lastSeq, change.seq)))
            }
          })
          const [first, ...rest] = statements
          if (first !== undefined) await db.batch([first, ...rest])
        }),
      ownedBy: (ownerId, { after, take }) =>
        Effect.gen(function* () {
          const from = after === undefined ? undefined : parseCursor(after)
          const rows = yield* Effect.promise(() =>
            drizzle(env().DB)
              .select(columns)
              .from(artifact)
              .where(
                and(
                  eq(artifact.ownerId, ownerId),
                  from &&
                    or(
                      lt(artifact.updatedAt, from.updatedAt),
                      and(eq(artifact.updatedAt, from.updatedAt), gt(artifact.id, from.id)),
                    ),
                ),
              )
              .orderBy(desc(artifact.updatedAt), asc(artifact.id))
              .limit(take + 1),
          )
          const entries = (yield* decodeRows(rows).pipe(Effect.orDie)).slice(0, take)
          const last = entries.at(-1)
          return { entries, cursor: rows.length > take && last !== undefined ? cursorOf(last) : null }
        }),
    }),
  ),
)
