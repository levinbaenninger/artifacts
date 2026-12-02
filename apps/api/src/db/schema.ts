import { defineRelations } from "drizzle-orm"
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
// Generated: `pnpm dlx auth@1.7.29 generate --config src/auth.cli.ts --output src/db/auth-schema.ts -y`
import * as authSchema from "./auth-schema.ts"

/**
 * The `Library` projection's table: one row per live artifact. No foreign key to `user`, so a write for a valid
 * event cannot fail; a projection whose write fails is retried without end.
 */
export const artifact = sqliteTable(
  "artifact",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    title: text("title").notNull(),
    kind: text("kind", { enum: ["html", "markdown"] }).notNull(),
    visibility: text("visibility", { enum: ["private", "link"] })
      .notNull()
      .default("private"),
    latestVersion: integer("latest_version").notNull().default(0),
    createdAt: integer("created_at").notNull(), // epoch millis
    updatedAt: integer("updated_at").notNull(),
    /** The `seq` of the last event applied to the row: a redelivered event changes nothing. */
    lastSeq: integer("last_seq").notNull().default(0),
  },
  (t) => [index("artifact_owner_updated_idx").on(t.ownerId, t.updatedAt)],
)

export const { authRelations, ...authTables } = authSchema // user, session, account, verification, apikey
export const relations = { ...defineRelations({ artifact, ...authTables }), ...authRelations }
