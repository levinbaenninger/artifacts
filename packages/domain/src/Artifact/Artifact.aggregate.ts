import * as Domain from "@alchemy.run/domain"
import { Effect, Schema } from "effect"
import { CurrentActor } from "../CurrentActor.context.ts"
import { UserId } from "../User.id.ts"
import { ArtifactId } from "./Artifact.id.ts"
import { ArtifactNotFound } from "./ArtifactNotFound.rejection.ts"
import { ChangeVisibility, VisibilityChanged } from "./ChangeVisibility.command.ts"
import { Kind, MAX_CONTENT_BYTES, Title, Version, Visibility } from "./Content.ts"
import { ContentTooLarge } from "./ContentTooLarge.rejection.ts"
import { ArtifactAlreadyExists, ArtifactCreated, CreateArtifact } from "./CreateArtifact.command.ts"
import { ArtifactDeleted, DeleteArtifact } from "./DeleteArtifact.command.ts"
import { PublishVersion, VersionPublished } from "./PublishVersion.command.ts"
import { ArtifactRenamed, RenameArtifact } from "./RenameArtifact.command.ts"

export const ArtifactState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Live", {
    ownerId: UserId,
    title: Title,
    kind: Kind,
    visibility: Visibility,
    latestVersion: Schema.Int,
  }),
  // An id is never reused.
  Schema.TaggedStruct("Deleted", {}),
])
export type ArtifactState = typeof ArtifactState.Type
type Live = Extract<ArtifactState, { _tag: "Live" }>

/** The live artifact if `userId` owns it; otherwise the one rejection every refusal shares. */
const ownedBy = (state: ArtifactState, id: ArtifactId, userId: UserId): Live | ArtifactNotFound =>
  state._tag === "Live" && state.ownerId === userId ? state : new ArtifactNotFound({ id })

const tooLarge = (sizeBytes: number) =>
  sizeBytes > MAX_CONTENT_BYTES
    ? new ContentTooLarge({ maxBytes: MAX_CONTENT_BYTES, actualBytes: sizeBytes })
    : undefined

const latest = (state: ArtifactState) => ({ version: Version.make(state._tag === "Live" ? state.latestVersion : 1) })

/** One artifact: its owner, title, visibility and version counter. One instance, one writer. */
export class Artifact extends Domain.Aggregate("Artifact", {
  id: ArtifactId,
  state: ArtifactState,
  initial: { _tag: "Absent" },
  commands: [CreateArtifact, PublishVersion, RenameArtifact, ChangeVisibility, DeleteArtifact],
  decide: {
    CreateArtifact: Effect.fn(function* (state, cmd, { id }) {
      if (state._tag !== "Absent") return yield* new ArtifactAlreadyExists({ id })
      const large = tooLarge(cmd.sizeBytes)
      if (large) return yield* large
      const { userId } = yield* CurrentActor
      const { title, kind, visibility, sha256, sizeBytes, source } = cmd
      return [
        new ArtifactCreated({ ownerId: userId, title, kind, visibility }),
        new VersionPublished({ version: Version.make(1), sha256, sizeBytes, source }),
      ]
    }),
    PublishVersion: Effect.fn(function* (state, cmd, { id }) {
      const live = ownedBy(state, id, (yield* CurrentActor).userId)
      if (live._tag !== "Live") return yield* live
      const large = tooLarge(cmd.sizeBytes)
      if (large) return yield* large
      const { sha256, sizeBytes, source } = cmd
      const published = new VersionPublished({
        version: Version.make(live.latestVersion + 1),
        sha256,
        sizeBytes,
        source,
      })
      return cmd.title !== null && cmd.title !== live.title
        ? [published, new ArtifactRenamed({ title: cmd.title })]
        : [published]
    }),
    RenameArtifact: Effect.fn(function* (state, cmd, { id }) {
      const live = ownedBy(state, id, (yield* CurrentActor).userId)
      if (live._tag !== "Live") return yield* live
      return cmd.title === live.title ? [] : [new ArtifactRenamed({ title: cmd.title })]
    }),
    ChangeVisibility: Effect.fn(function* (state, cmd, { id }) {
      const live = ownedBy(state, id, (yield* CurrentActor).userId)
      if (live._tag !== "Live") return yield* live
      return cmd.visibility === live.visibility ? [] : [new VisibilityChanged({ visibility: cmd.visibility })]
    }),
    DeleteArtifact: Effect.fn(function* (state, _cmd, { id }) {
      const live = ownedBy(state, id, (yield* CurrentActor).userId)
      if (live._tag !== "Live") return yield* live
      return [new ArtifactDeleted({})]
    }),
  },
  evolve: {
    ArtifactCreated: (_, { ownerId, title, kind, visibility }) => ({
      _tag: "Live" as const,
      ownerId,
      title,
      kind,
      visibility,
      latestVersion: 0,
    }),
    VersionPublished: (s, e) => (s._tag === "Live" ? { ...s, latestVersion: e.version } : s),
    ArtifactRenamed: (s, e) => (s._tag === "Live" ? { ...s, title: e.title } : s),
    VisibilityChanged: (s, e) => (s._tag === "Live" ? { ...s, visibility: e.visibility } : s),
    ArtifactDeleted: () => ({ _tag: "Deleted" as const }),
  },
  reply: { CreateArtifact: latest, PublishVersion: latest },
}) {}
