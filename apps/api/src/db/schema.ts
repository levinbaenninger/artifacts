import { defineRelations } from "drizzle-orm"
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"
// Generated: `pnpm dlx auth@1.7.29 generate --config src/auth.cli.ts --output src/db/auth-schema.ts -y`
import * as authSchema from "./auth-schema.ts"

export const artifact = sqliteTable(
  "artifact",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => authSchema.user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: text("kind", { enum: ["html", "markdown"] }).notNull(),
    visibility: text("visibility", { enum: ["private", "link"] })
      .notNull()
      .default("private"),
    latestVersion: integer("latest_version").notNull().default(0), // 0 only inside the create batch
    createdAt: integer("created_at").notNull(), // epoch millis
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("artifact_owner_updated_idx").on(t.ownerId, t.updatedAt)],
)

export const artifactVersion = sqliteTable(
  "artifact_version",
  {
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifact.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    sha256: text("sha256").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    source: text("source"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.artifactId, t.version] })],
)

export const { authRelations, ...authTables } = authSchema // user, session, account, verification, apikey
export const relations = { ...defineRelations({ artifact, artifactVersion, ...authTables }), ...authRelations }
