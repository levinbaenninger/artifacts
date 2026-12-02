import {
  ArtifactId,
  ArtifactNotFound,
  ContentTooLarge,
  MAX_CONTENT_BYTES,
  PublishConflict,
  Version,
} from "@artifacts/domain"
import type { CreateArtifact, Kind, PublishVersion, UpdateArtifact, UserId } from "@artifacts/domain"
import { and, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer } from "effect"
import { Artifacts } from "./Artifacts.ts"
import { Db } from "./db/Db.ts"
import { artifact } from "./db/schema.ts"
import { RuntimeEnv } from "./RuntimeEnv.ts"

const contentTypes: Record<Kind, string> = {
  html: "text/html; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"

/** 16 characters of [a-z0-9]. Bytes >= 252 are redrawn so every character is equally likely. */
const newArtifactId = () => {
  let id = ""
  while (id.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 252 && id.length < 16) id += ID_ALPHABET[byte % 36]
    }
  }
  return ArtifactId.make(id)
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("")

/** R2 key: content-addressed inside the artifact, so a retried put is a no-op and delete is one prefix. */
const objectKey = (id: ArtifactId, sha256: string) => `artifacts/${id}/${sha256}`

/** Writes. Every publish puts the bytes in R2 first, then commits one D1 batch (docs/plan.md §6). */
export class Publisher extends Context.Service<
  Publisher,
  {
    create(owner: UserId, input: typeof CreateArtifact.Type): Effect.Effect<ArtifactId, ContentTooLarge>
    /** Returns the new version. */
    publishVersion(
      owner: UserId,
      id: ArtifactId,
      input: typeof PublishVersion.Type,
    ): Effect.Effect<Version, ArtifactNotFound | ContentTooLarge | PublishConflict>
    update(owner: UserId, id: ArtifactId, patch: typeof UpdateArtifact.Type): Effect.Effect<void, ArtifactNotFound>
    remove(owner: UserId, id: ArtifactId): Effect.Effect<void, ArtifactNotFound>
  }
>()("artifacts/Publisher") {
  static readonly layer = Layer.effect(
    Publisher,
    Effect.gen(function* () {
      const db = yield* Db
      const artifacts = yield* Artifacts
      const runtimeEnv = yield* RuntimeEnv

      const encode = (content: string) => {
        const bytes = new TextEncoder().encode(content)
        return bytes.byteLength > MAX_CONTENT_BYTES
          ? Effect.fail(new ContentTooLarge({ maxBytes: MAX_CONTENT_BYTES, actualBytes: bytes.byteLength }))
          : Effect.succeed(bytes)
      }

      const store = Effect.fn("Publisher.store")(function* (id: ArtifactId, kind: Kind, bytes: Uint8Array) {
        const sha256 = hex(yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes)))
        yield* Effect.promise(() =>
          runtimeEnv().BUCKET.put(objectKey(id, sha256), bytes, { httpMetadata: { contentType: contentTypes[kind] } }),
        )
        return { sha256, sizeBytes: bytes.byteLength }
      })

      /**
       * Commits `first` (if any) and the next version in one D1 transaction. The version number comes from the
       * artifact row inside the transaction, so concurrent publishes get distinct, contiguous versions. [S6]
       */
      const commit = Effect.fn("Publisher.commit")(function* (
        owner: UserId,
        id: ArtifactId,
        blob: { readonly sha256: string; readonly sizeBytes: number },
        {
          source,
          title,
          now,
        }: { readonly source: string | undefined; readonly title: string | undefined; readonly now: number },
        first: ReadonlyArray<D1PreparedStatement> = [],
      ) {
        const env = runtimeEnv()
        const results = yield* Effect.promise(() =>
          env.DB.batch<{ latest_version: number }>([
            ...first,
            env.DB.prepare(
              `INSERT INTO artifact_version (artifact_id, version, sha256, size_bytes, source, created_at)
                   SELECT id, latest_version + 1, ?2, ?3, ?4, ?5 FROM artifact WHERE id = ?1 AND owner_id = ?6`,
            ).bind(id, blob.sha256, blob.sizeBytes, source ?? null, now, owner),
            env.DB.prepare(
              `UPDATE artifact SET latest_version = latest_version + 1, updated_at = ?2, title = COALESCE(?3, title)
                   WHERE id = ?1 AND owner_id = ?4 RETURNING latest_version`,
            ).bind(id, now, title ?? null, owner),
          ]),
        ).pipe(
          Effect.catchDefect((defect) =>
            String(defect).includes("UNIQUE constraint failed: artifact_version")
              ? Effect.fail(new PublishConflict({ id }))
              : Effect.die(defect),
          ),
        )
        const latest = results.at(-1)?.results[0]?.latest_version
        // No row back: the artifact was deleted between the read and the batch.
        if (latest === undefined) return yield* new ArtifactNotFound({ id })
        return Version.make(latest)
      })

      return Publisher.of({
        create: Effect.fn("Publisher.create")(function* (owner, input) {
          const bytes = yield* encode(input.content)
          const id = newArtifactId()
          const blob = yield* store(id, input.kind, bytes)
          const now = yield* Clock.currentTimeMillis
          const insert = runtimeEnv()
            .DB.prepare(
              `INSERT INTO artifact (id, owner_id, title, kind, visibility, latest_version, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)`,
            )
            .bind(id, owner, input.title, input.kind, input.visibility ?? "private", now)
          yield* commit(owner, id, blob, { source: input.source, title: undefined, now }, [insert]).pipe(
            Effect.catchTags({ ArtifactNotFound: Effect.die, PublishConflict: Effect.die }),
          )
          return id
        }),
        publishVersion: Effect.fn("Publisher.publishVersion")(function* (owner, id, input) {
          const bytes = yield* encode(input.content)
          const a = yield* artifacts.owned(owner, id)
          const blob = yield* store(id, a.kind, bytes)
          const now = yield* Clock.currentTimeMillis
          return yield* commit(owner, id, blob, { source: input.source, title: input.title, now })
        }),
        update: Effect.fn("Publisher.update")(function* (owner, id, patch) {
          yield* artifacts.owned(owner, id)
          const now = yield* Clock.currentTimeMillis
          const rows = yield* db
            .update(artifact)
            .set({ ...patch, updatedAt: now })
            .where(and(eq(artifact.id, id), eq(artifact.ownerId, owner)))
            .returning({ id: artifact.id })
            .pipe(Effect.orDie)
          // The owner_id guard repeats the policy check; no row back means it was deleted in between.
          if (rows.length === 0) return yield* new ArtifactNotFound({ id })
        }),
        remove: Effect.fn("Publisher.remove")(function* (owner, id) {
          yield* artifacts.owned(owner, id)
          // Versions go with the row (ON DELETE CASCADE); the objects go after, by prefix.
          const rows = yield* db
            .delete(artifact)
            .where(and(eq(artifact.id, id), eq(artifact.ownerId, owner)))
            .returning({ id: artifact.id })
            .pipe(Effect.orDie)
          if (rows.length === 0) return yield* new ArtifactNotFound({ id })
          const bucket = runtimeEnv().BUCKET
          yield* Effect.promise(async () => {
            let cursor: string | undefined
            do {
              const page = await bucket.list({ prefix: `artifacts/${id}/`, ...(cursor ? { cursor } : {}) })
              if (page.objects.length > 0) await bucket.delete(page.objects.map((o) => o.key))
              cursor = page.truncated ? page.cursor : undefined
            } while (cursor)
          })
        }),
      })
    }),
  )
}
