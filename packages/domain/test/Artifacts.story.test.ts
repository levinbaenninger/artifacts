import * as Domain from "@alchemy.run/domain"
import { Story } from "@alchemy.run/domain/Story"
import { Effect, Layer, type Scope } from "effect"
import { describe, expect, it } from "vite-plus/test"
import { Artifact } from "../src/Artifact/Artifact.aggregate.ts"
import { ArtifactId } from "../src/Artifact/Artifact.id.ts"
import { ArtifactDetail } from "../src/Artifact/ArtifactDetail.view.ts"
import { ArtifactNotFound } from "../src/Artifact/ArtifactNotFound.rejection.ts"
import { ChangeVisibility, VisibilityChanged } from "../src/Artifact/ChangeVisibility.command.ts"
import { MAX_CONTENT_BYTES, Sha256, Version } from "../src/Artifact/Content.ts"
import { ContentTooLarge } from "../src/Artifact/ContentTooLarge.rejection.ts"
import { ArtifactAlreadyExists, ArtifactCreated, CreateArtifact } from "../src/Artifact/CreateArtifact.command.ts"
import { ArtifactDeleted, DeleteArtifact } from "../src/Artifact/DeleteArtifact.command.ts"
import { PublishVersion, VersionPublished } from "../src/Artifact/PublishVersion.command.ts"
import { ArtifactRenamed, RenameArtifact } from "../src/Artifact/RenameArtifact.command.ts"
import { SharedArtifact, VersionShared } from "../src/Artifact/SharedArtifact.view.ts"
import { Artifacts, ArtifactsHandlers } from "../src/Artifacts.model.ts"
import { CurrentActor } from "../src/CurrentActor.context.ts"
import { BlobStore } from "../src/Library/BlobStore.ts"
import { MemoryLibraryStore } from "../src/Library/LibraryStore.ts"
import { MyArtifacts } from "../src/Library/MyArtifacts.query.ts"
import { OwnerApi } from "../src/OwnerApi.api.ts"
import { Session } from "../src/Session.middleware.ts"
import { ShareApi } from "../src/ShareApi.api.ts"
import { UserId } from "../src/User.id.ts"

/** The model's handlers over the memory library and a blob store that records what it was asked to remove. */
const world = () => {
  const removed: Array<ArtifactId> = []
  const blobs = Layer.succeed(BlobStore, { removeAll: (id) => Effect.sync(() => void removed.push(id)) })
  const handlers = ArtifactsHandlers.pipe(Layer.provide(Layer.mergeAll(MemoryLibraryStore, blobs)))
  return { removed, handlers, story: Story.make(Artifacts, { layer: handlers }) }
}

const a1 = Artifact.ref(ArtifactId.make("aaaaaaaaaaaaaaaa"))
const a2 = Artifact.ref(ArtifactId.make("bbbbbbbbbbbbbbbb"))
const a3 = Artifact.ref(ArtifactId.make("cccccccccccccccc"))
const sam = { userId: UserId.make("sam") }
const alex = { userId: UserId.make("alex") }
const t0 = "2026-12-02T10:00:00Z"
const at = (minutes: number) => Date.parse(t0) + minutes * 60_000

const sha = (c: string) => Sha256.make(c.repeat(64))
const blob = (c: string) => ({ sha256: sha(c), sizeBytes: 10, source: null })
const fields = (title: string) => ({ title, kind: "html", visibility: "private", ...blob("a") }) as const
const create = (title: string) => new CreateArtifact(fields(title))
const createdBy = (owner: { userId: UserId }, title: string) =>
  new ArtifactCreated({ ownerId: owner.userId, title, kind: "html", visibility: "private" })
const published = (version: number, c: string) => new VersionPublished({ version: Version.make(version), ...blob(c) })
const created = createdBy(sam, "Notes")

it("the model is well defined", () => expect(Domain.verify(Artifacts)).toEqual([]))

describe("Artifact", () => {
  it("create records the artifact and version 1, and an id is never taken twice", () =>
    Effect.runPromise(
      world().story(
        Story.clock(t0),
        Story.provide(CurrentActor, sam),
        Story.when(a1, create("Notes")),
        Story.then(a1, created, published(1, "a")),
        Story.replied({ version: Version.make(1) }),
        Story.view(ArtifactDetail, a1, {
          ownerId: sam.userId,
          title: "Notes",
          kind: "html",
          visibility: "private",
          latestVersion: 1,
          createdAt: at(0),
          updatedAt: at(0),
        }),
        Story.provide(CurrentActor, alex),
        Story.when(a1, create("Mine now")),
        Story.rejected(new ArtifactAlreadyExists({ id: a1.id })),
        Story.then(a1),
      ),
    ))

  it("publish numbers versions from state; a new title renames in the same decision, the same title does not", () => {
    const { story, removed } = world()
    return Effect.runPromise(
      story(
        Story.clock(t0),
        Story.given(a1, created, published(1, "a")),
        Story.provide(CurrentActor, sam),
        Story.advance("1 minute"),
        Story.when(a1, new PublishVersion({ ...blob("b"), title: null })),
        Story.then(a1, published(2, "b")),
        Story.replied({ version: Version.make(2) }),
        Story.when(a1, new PublishVersion({ ...blob("c"), title: "Notes v3" })),
        Story.then(a1, published(3, "c"), new ArtifactRenamed({ title: "Notes v3" })),
        Story.replied({ version: Version.make(3) }),
        Story.when(a1, new PublishVersion({ ...blob("d"), title: "Notes v3" })),
        Story.then(a1, published(4, "d")),
        Story.replied({ version: Version.make(4) }),
        Story.view(ArtifactDetail, a1, { title: "Notes v3", latestVersion: 4, createdAt: at(0), updatedAt: at(1) }),
      ),
    ).then(() => expect(removed).toEqual([]))
  })

  it("rename and change visibility record their event, and nothing when nothing changes", () =>
    Effect.runPromise(
      world().story(
        Story.given(a1, created, published(1, "a")),
        Story.provide(CurrentActor, sam),
        Story.when(a1, new RenameArtifact({ title: "Renamed" })),
        Story.then(a1, new ArtifactRenamed({ title: "Renamed" })),
        Story.when(a1, new RenameArtifact({ title: "Renamed" })),
        Story.then(a1),
        Story.when(a1, new ChangeVisibility({ visibility: "link" })),
        Story.then(a1, new VisibilityChanged({ visibility: "link" })),
        Story.when(a1, new ChangeVisibility({ visibility: "link" })),
        Story.then(a1),
        Story.view(ArtifactDetail, a1, { title: "Renamed", visibility: "link" }),
      ),
    ))

  it("another user gets the answer a missing artifact gets, and nothing is recorded", () =>
    Effect.runPromise(
      world().story(
        Story.given(a1, created, published(1, "a")),
        Story.provide(CurrentActor, alex),
        Story.when(a1, new PublishVersion({ ...blob("b"), title: null })),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, new RenameArtifact({ title: "Mine" })),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, new ChangeVisibility({ visibility: "link" })),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, new DeleteArtifact({})),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.then(a1),
        Story.view(ArtifactDetail, a1, {
          ownerId: sam.userId,
          title: "Notes",
          visibility: "private",
          latestVersion: 1,
        }),
      ),
    ))

  it("an artifact that was never created is not found", () =>
    Effect.runPromise(
      world().story(
        Story.provide(CurrentActor, sam),
        Story.when(a2, new PublishVersion({ ...blob("b"), title: null })),
        Story.rejected(new ArtifactNotFound({ id: a2.id })),
        Story.when(a2, new RenameArtifact({ title: "Mine" })),
        Story.rejected(new ArtifactNotFound({ id: a2.id })),
        Story.when(a2, new ChangeVisibility({ visibility: "link" })),
        Story.rejected(new ArtifactNotFound({ id: a2.id })),
        Story.when(a2, new DeleteArtifact({})),
        Story.rejected(new ArtifactNotFound({ id: a2.id })),
        Story.then(a2),
      ),
    ))

  it("a deleted artifact is not found by its owner, and its id is never reused", () =>
    Effect.runPromise(
      world().story(
        Story.given(a1, created, published(1, "a"), new ArtifactDeleted({})),
        Story.provide(CurrentActor, sam),
        Story.when(a1, new PublishVersion({ ...blob("b"), title: null })),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, new RenameArtifact({ title: "Back" })),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, new ChangeVisibility({ visibility: "link" })),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, new DeleteArtifact({})),
        Story.rejected(new ArtifactNotFound({ id: a1.id })),
        Story.when(a1, create("Again")),
        Story.rejected(new ArtifactAlreadyExists({ id: a1.id })),
        Story.then(a1),
      ),
    ))

  it("content over the limit is refused on create and on publish, before anything is recorded", () =>
    Effect.runPromise(
      world().story(
        Story.given(a1, created, published(1, "a")),
        Story.provide(CurrentActor, sam),
        Story.when(a2, new CreateArtifact({ ...fields("Big"), sizeBytes: MAX_CONTENT_BYTES + 1 })),
        Story.rejected(new ContentTooLarge({ maxBytes: MAX_CONTENT_BYTES, actualBytes: MAX_CONTENT_BYTES + 1 })),
        Story.then(a2),
        Story.when(a1, new PublishVersion({ ...blob("b"), sizeBytes: MAX_CONTENT_BYTES + 1, title: null })),
        Story.rejected(new ContentTooLarge({ maxBytes: MAX_CONTENT_BYTES, actualBytes: MAX_CONTENT_BYTES + 1 })),
        Story.then(a1),
      ),
    ))
})

describe("SharedArtifact", () => {
  it("follows the artifact with no owner, and emits each version as a link holder may resolve it", () =>
    Effect.runPromise(
      world().story(
        Story.given(a1, created, published(1, "a")),
        Story.provide(CurrentActor, sam),
        Story.when(a1, new ChangeVisibility({ visibility: "link" })),
        Story.then(a1, new VisibilityChanged({ visibility: "link" })),
        Story.when(a1, new PublishVersion({ ...blob("b"), title: "Shared notes" })),
        Story.then(a1, published(2, "b"), new ArtifactRenamed({ title: "Shared notes" })),
        Story.view(SharedArtifact, a1, { title: "Shared notes", kind: "html", visibility: "link", latestVersion: 2 }),
        Story.view(SharedArtifact, a1, (shared) => expect(shared).not.toHaveProperty("ownerId")),
        Story.emitted(SharedArtifact, a1, [
          new VersionShared({ version: Version.make(1), sha256: sha("a") }),
          new VersionShared({ version: Version.make(2), sha256: sha("b") }),
        ]),
      ),
    ))
})

describe("MyArtifacts", () => {
  it("lists the caller's own artifacts, most recently updated first", () =>
    Effect.runPromise(
      world().story(
        Story.clock(t0),
        Story.given(a1, createdBy(sam, "First"), published(1, "a")),
        Story.advance("1 minute"),
        Story.given(a2, createdBy(alex, "Alex's"), published(1, "a")),
        Story.advance("1 minute"),
        Story.given(a3, createdBy(sam, "Third"), published(1, "a")),
        Story.provide(CurrentActor, sam),
        Story.query(MyArtifacts, {}, [
          { id: a3.id, ownerId: sam.userId, title: "Third", latestVersion: 1, createdAt: at(2), updatedAt: at(2) },
          { id: a1.id, ownerId: sam.userId, title: "First", latestVersion: 1, createdAt: at(0), updatedAt: at(0) },
        ]),
        Story.query(
          MyArtifacts,
          {},
          (page) => {
            expect(page.entries.map((row) => row.id)).toEqual([a3.id])
            expect(page.cursor).not.toBeNull()
          },
          { take: 1 },
        ),
        Story.advance("1 minute"),
        Story.when(a1, new RenameArtifact({ title: "First, renamed" })),
        Story.then(a1, new ArtifactRenamed({ title: "First, renamed" })),
        Story.query(MyArtifacts, {}, [{ id: a1.id, title: "First, renamed", updatedAt: at(3) }, { id: a3.id }]),
        Story.provide(CurrentActor, alex),
        Story.query(MyArtifacts, {}, [{ id: a2.id, ownerId: alex.userId }]),
      ),
    ))
})

describe("DeleteArtifact", () => {
  it("removes the artifact from both views, the library and the blob store", () => {
    const { story, removed } = world()
    return Effect.runPromise(
      story(
        Story.given(a1, created, published(1, "a"), new VisibilityChanged({ visibility: "link" })),
        Story.provide(CurrentActor, sam),
        Story.query(MyArtifacts, {}, [{ id: a1.id }]),
        Story.when(a1, new DeleteArtifact({})),
        Story.then(a1, new ArtifactDeleted({})),
        Story.view(ArtifactDetail, a1, Story.none),
        Story.view(SharedArtifact, a1, Story.none),
        Story.query(MyArtifacts, {}, []),
      ),
    ).then(() => expect(new Set(removed)).toEqual(new Set([a1.id])))
  })
})

/** Reads through the Apis, so each view's `validate` and the query's paging run as a client meets them. */
describe("through the Apis", () => {
  const host = () => Artifacts.layer(world().handlers).pipe(Layer.provide(Domain.InMemory))
  const as = (actor: { userId: UserId }) =>
    OwnerApi.clientInProcess.pipe(
      Effect.provideService(Session, (effect) => Effect.provideService(effect, CurrentActor, actor)),
    )
  const run = <A, E>(test: Effect.Effect<A, E, Layer.Success<ReturnType<typeof host>> | Scope.Scope>) =>
    Effect.runPromise(test.pipe(Effect.scoped, Effect.provide(host())))

  it("only the owner reads ArtifactDetail", () =>
    run(
      Effect.gen(function* () {
        const owner = yield* as(sam)
        const other = yield* as(alex)
        const receipt = yield* owner.CreateArtifact(a1.id, fields("Notes"))
        expect(yield* owner.ArtifactDetail.get(a1.id, { atLeast: receipt })).toMatchObject({ ownerId: sam.userId })
        expect(yield* Effect.flip(other.ArtifactDetail.get(a1.id, { atLeast: receipt }))).toEqual(
          new ArtifactNotFound({ id: a1.id }),
        )
        expect(yield* Effect.flip(owner.ArtifactDetail.get(a2.id))).toEqual(new ArtifactNotFound({ id: a2.id }))
      }),
    ))

  it("a link holder reads SharedArtifact only while it is shared by link", () =>
    run(
      Effect.gen(function* () {
        const owner = yield* as(sam)
        const anyone = yield* ShareApi.clientInProcess
        const created = yield* owner.CreateArtifact(a1.id, fields("Notes"))
        expect(yield* Effect.flip(anyone.SharedArtifact.get(a1.id, { atLeast: created }))).toEqual(
          new ArtifactNotFound({ id: a1.id }),
        )
        const shared = yield* owner.ChangeVisibility(a1.id, { visibility: "link" })
        expect(yield* anyone.SharedArtifact.get(a1.id, { atLeast: shared })).toMatchObject({
          title: "Notes",
          visibility: "link",
          latestVersion: 1,
        })
        const unshared = yield* owner.ChangeVisibility(a1.id, { visibility: "private" })
        expect(yield* Effect.flip(anyone.SharedArtifact.get(a1.id, { atLeast: unshared }))).toEqual(
          new ArtifactNotFound({ id: a1.id }),
        )
        yield* owner.ChangeVisibility(a1.id, { visibility: "link" })
        const deleted = yield* owner.DeleteArtifact(a1.id)
        expect(yield* Effect.flip(anyone.SharedArtifact.get(a1.id, { atLeast: deleted }))).toEqual(
          new ArtifactNotFound({ id: a1.id }),
        )
      }),
    ))

  it("MyArtifacts continues on a second page from the cursor of the first", () =>
    run(
      Effect.gen(function* () {
        const owner = yield* as(sam)
        yield* (yield* as(alex)).CreateArtifact(a2.id, fields("Notes"))
        yield* owner.CreateArtifact(a1.id, fields("Notes"))
        const last = yield* owner.CreateArtifact(a3.id, fields("Notes"))
        const first = yield* owner.MyArtifacts({}, { take: 1, atLeast: last })
        expect(first.entries).toHaveLength(1)
        expect(first.cursor).not.toBeNull()
        const second = yield* owner.MyArtifacts({}, { take: 1, after: first.cursor ?? "" })
        expect(second.cursor).toBeNull()
        const ids = [...first.entries, ...second.entries].map((row) => row.id)
        expect(ids.toSorted()).toEqual([a1.id, a3.id])
      }),
    ))
})
