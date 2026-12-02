# artifacts: redesign on `@alchemy.run/domain`

Status: built through D4, 2026-12-02; §13 lists what changed on the way. The user asked for "Alchemy (Cloudflare + Domain + Effect Clusters if it makes
sense)"; Domain is the package `@alchemy.run/domain` (2.0.0-beta.87). This plan moves the write path and the read
models of `apps/api` onto a domain model, following the package's `alchemy-domain` skill. The public HTTP contract,
auth, R2, the content Worker and signed URLs do not change. It was spiked end to end under `alchemy dev` in
`spikes/domain/` (gitignored); [research/domain-spike-evidence.md](research/domain-spike-evidence.md) (and `logs/` in the spike dir) hold the raw output behind every `D<n>` and `C<n>`.

## 1. Spike findings

| id | finding | status |
|---|---|---|
| D1 | The model of §4 type-checks; 9 story tests pass in memory; `Domain.verify(Artifacts)` is `[]`. Stories run with plain `Effect.runPromise`, so `vite-plus/test` is enough. | run |
| D2 | On Cloudflare-native Durable Objects, `alchemy dev` boots with an empty HOME and no Cloudflare env: `Plan: 8 to create, 22 binding changes`, `Done: 8 succeeded (3.9s)`. | run |
| D3 | A copy of the unchanged public HttpApi, served by handlers that call the model through `clientInProcess`, passes the repo's `scripts/smoke.ts` unchanged: `22 passed, 0 failed`, twice. That covers Better Auth by cookie and API key, 5 concurrent publishes giving versions 3..7, a second user's 404s, share by link, 413/400, and delete removing the R2 object. | run |
| D4 | Local latency through the public API (n=20): create/publish/update/remove p50 35-40 ms, get 4.5 ms, list 6.7 ms. `GET /api/artifacts` right after a write showed it 40 of 40 times. The current path was not measured. | run |
| D5 | The domain's own Api at `/api/domain`, behind a `Session` middleware backed by Better Auth: no cookie gives `Unauthorized`; `ArtifactDetail.watch` over WebSocket pushed versions `[1,2,3]` as another client published. | run (Node client) |
| D6 | `toMcp(OwnerApi)` with `McpServer.layerHttpRequestScoped`, protocol 2026-07-28: 6 tools with our descriptions; no key fails typed `Unauthorized`; an API key lists, renames and reads. | run |
| C1 | Effect Cluster hosting does not start under Node as installed: `alchemy/Runtime/Bootstrap` is exported as a `.ts` file inside `node_modules` (`Stripping types is currently unsupported for files under node_modules`). | run |
| C2 | With that export patched by hand it boots without an account: a second Worker `RunnersPool`, three DO classes, a gateway token, a `* * * * *` cron. | run |
| C3 | On that host smoke is `10 passed, 12 failed`. Projection handlers run in the pool Worker, whose env holds only `CLUSTER_*` and `ALCHEMY_*` keys; `DB` and `BUCKET` are on the Api Worker. Alchemy's binding services bind to the Api Worker (`[Api/Db] create`) and resolve to `undefined` in the pool. The pool Worker's props are fixed in source. | run + source |
| C4 | On that host `watch` over WebSocket fails (`Not an upgradeable ServerRequest`; the skill says "Neither platform holds WebSockets"), and a view read right after a command returned `ArtifactNotFound`: the view had not applied it yet. | run |
| C5 | A projection whose handler fails is retried without end, so a store write must not be able to fail for a valid event. | run |

Not verified: `alchemy deploy` of the DO classes and the deploy-time backfill (needs an account); `vp run check`
(the Effect lint preset) on model code; `Stack` and `AlchemyContext` read inside a class Worker's props Effect; the
drizzle form of the store SQL (raw D1 statements ran); a WebSocket upgrade through the web front-door; the domain
client in a browser. Each is the first check of the unit that needs it (§10).

## 2. Decisions

1. **Host on Cloudflare-native Durable Objects** (`DomainCloudflare.layerDurableObjects()`), not Effect Cluster. The
   user prefers Effect Cluster if it fits; on beta.87 it does not: it cannot be imported under Node without patching
   `alchemy` (C1); the model's handlers cannot reach D1 or R2, which the list projection and the blob sweep need
   (C3); live reads are missing (C4). It also adds a second Worker, a gateway hop per call, a per-minute cron and
   `@effect/sql-pg`. The platform is one Layer passed to `hostArtifacts(platform)` (§6): one file to switch later.
2. **The public HttpApi stays frozen.** The skill's rule for "clients you don't control" is an `HttpApi` of its own
   whose handlers call the model through `clientInProcess`; `toHttpApi`, `toMcp` and `toCli` are for internal
   tools. Confirmed by D3. `PublishConflict` stays in the contract and is no longer produced.
3. **No package is renamed.** The model goes into `packages/domain` beside the contract, exported by path
   (`"./*": "./src/*.ts"`); `"."` keeps exporting the contract. The CLI (merged) and the in-flight web branch import
   only `@artifacts/domain` (12 files) and need no change. The skill's rule holds: the package imports only
   `@alchemy.run/domain`, `alchemy` (types) and `effect`. Ids and value schemas move out of `Api.ts` into their own
   files and `Api.ts` re-exports them: a PR of its own, as AGENTS.md requires, changing nothing it exports. A
   handler imports the contract as a namespace, since names overlap (`Artifact`, `CreateArtifact`).
4. **Bytes go to R2 before the command, in the handler.** `decide` is pure. The handler checks the byte size (413);
   for a publish it first asks the `ArtifactDetail` view, so only the owner can write under an artifact's prefix;
   it hashes, puts `artifacts/<id>/<sha256>`, then sends a command carrying `{ sha256, sizeBytes }`. A rejected or
   lost command leaves at most one unreferenced object, as today.
5. **Versioning and concurrency are the aggregate's job.** One Durable Object per artifact handles its commands one
   at a time; `decide` numbers the version from state. The D1 batch SQL of plan.md §6 is deleted (D3).
6. **Read models.** For the owner: the view `ArtifactDetail`. Its state is the head; the version history is the
   view's own event log, paged with `list` (no D1, no growing state). For a link holder: a second view,
   `SharedArtifact`, with no owner and narrower events, because a view is the security boundary. "My artifacts":
   the projection `Library` writes the existing D1 `artifact` table and the query `MyArtifacts` reads it. D1,
   because a query runs in the Worker where D1 is bound, a projection's Durable Object shares that Worker's
   bindings (D4), and a per-key object cannot answer a question across keys.
7. **Consistency.** Views and projections apply events after the commit. Every write handler waits for the
   projections (`Library.caughtUp(receipt)`) and reads the view with `atLeast: receipt` before it answers, so a
   writer reads their own write (D4). Another client may see the previous state for a few milliseconds.
8. **Auth.** Better Auth with Drizzle on D1 is unchanged. One function, `userOf(env, headers)`, serves two callers:
   the public HttpApi's `Authentication` middleware, after which the handler builds `clientInProcess` with a
   `Session` Layer that trusts that user; and `SessionLive`, the real `Session` middleware for direct clients of
   the domain Api (D5, D6).
9. **MCP: not in this redesign.** `toMcp` works (D6), but its publish tool takes a digest, not content, so an agent
   cannot publish through it. A publish tool has to be hand-written over the HTTP handler's publish function;
   `toMcp` could add the manage and read tools beside it. ADR 0001's "no MCP in v1" stands.
10. **Web: the public HttpApi stays the data path; live reads are optional.** The signed content link exists only
    in the public API, so the domain client cannot replace it. `ArtifactDetail.watch` through `OwnerApi.layerClient`
    and `Domain.protocolWebSocket` can tell an open page that a version landed (D5); it is a plain Effect `Stream`,
    usable from Effect UI without foldkit.

## 3. Layout

```
packages/domain/src/
├─ Api.ts ContentUrl.ts index.ts        # the public contract, as today (Policy.ts is deleted: nothing imports it)
├─ User.id.ts  CurrentActor.context.ts  Session.middleware.ts
├─ Artifact/   Artifact.id.ts  Content.ts (Kind, Visibility, Title, Source, Version, Sha256, MAX_CONTENT_BYTES, Blob)
│              Artifact.aggregate.ts  ArtifactNotFound.rejection.ts  ContentTooLarge.rejection.ts
│              CreateArtifact.command.ts  PublishVersion.command.ts  RenameArtifact.command.ts
│              ChangeVisibility.command.ts  DeleteArtifact.command.ts  ArtifactDetail.view.ts  SharedArtifact.view.ts
├─ Library/    Library.projection.ts  LibraryStore.ts  MyArtifacts.query.ts  BlobSweep.projection.ts  BlobStore.ts
└─ OwnerApi.api.ts  ShareApi.api.ts  Artifacts.model.ts
packages/domain/test/Artifacts.story.test.ts
apps/api/src/
├─ ApiWorker.ts (the Cloudflare.Worker class; replaces worker.ts)   Resources.ts (Db, Bucket, secrets, Content, apiProps)
├─ Hosting.ts (hostArtifacts)   RuntimeEnv.ts   auth.ts   Session.ts   Blobs.ts   D1LibraryStore.ts
└─ handlers/{account,artifacts,share,meta}.ts
```

Other packages import the model by path (`@artifacts/domain/Artifact/Artifact.aggregate`); it has no barrel.

## 4. Building blocks

This ran in the spike, which kept its own copies of the value schemas. On Cloudflare the Layer declares 10 Durable
Object classes and a backfill Workflow; an artifact uses up to five objects.

```ts
// CurrentActor.context.ts, Session.middleware.ts
export class CurrentActor extends Domain.RequestContext<CurrentActor>()("Artifacts/CurrentActor", Schema.Struct({ userId: UserId })) {}
export class Unauthorized extends Schema.TaggedError<Unauthorized, { readonly brand: unique symbol }>()("Unauthorized", {}) {}
export class Session extends RpcMiddleware.Service<Session, { provides: CurrentActor }>()("Artifacts/Session", { error: Unauthorized }) {}
// Artifact/Content.ts: bytes already stored outside the model, named by their digest
export const Blob = { sha256: Sha256, sizeBytes: Schema.Int } as const
/** Never created, deleted, or not the caller's: one answer, so an id never reveals that it exists. */
export class ArtifactNotFound extends Domain.Rejection("ArtifactNotFound", { id: ArtifactId }, { httpApiStatus: 404 }) {}
export class ContentTooLarge extends Domain.Rejection("ContentTooLarge", { maxBytes: Schema.Int, actualBytes: Schema.Int }, { httpApiStatus: 413 }) {}
export class ArtifactAlreadyExists extends Domain.Rejection("ArtifactAlreadyExists", { id: ArtifactId }) {} // in CreateArtifact.command.ts
// Events, each in the file of the command that records it
export class ArtifactCreated extends Domain.Event("ArtifactCreated", { ownerId: UserId, title: Title, kind: Kind, visibility: Visibility }) {}
export class VersionPublished extends Domain.Event("VersionPublished", { version: Version, ...Blob, source: Schema.NullOr(Source) }) {}
export class ArtifactRenamed extends Domain.Event("ArtifactRenamed", { title: Title }) {}
export class VisibilityChanged extends Domain.Event("VisibilityChanged", { visibility: Visibility }) {}
export class ArtifactDeleted extends Domain.Event("ArtifactDeleted", {}) {}
// Commands. `target, middleware` stands for `target: ArtifactId, middleware: [Session]`, written out in each file.
export class CreateArtifact extends Domain.Command("CreateArtifact", { target, middleware,   // the caller mints the id
  input: { title: Title, kind: Kind, visibility: Visibility, ...Blob, source: Schema.NullOr(Source) },
  events: [ArtifactCreated, VersionPublished], rejects: [ArtifactAlreadyExists, ContentTooLarge], reply: { version: Version } }) {}
export class PublishVersion extends Domain.Command("PublishVersion", { target, middleware,   // may rename in the same decision
  input: { ...Blob, source: Schema.NullOr(Source), title: Schema.NullOr(Title) },
  events: [VersionPublished, ArtifactRenamed], rejects: [ArtifactNotFound, ContentTooLarge], reply: { version: Version } }) {}
export class RenameArtifact extends Domain.Command("RenameArtifact", { target, middleware,
  input: { title: Title }, events: [ArtifactRenamed], rejects: [ArtifactNotFound] }) {}
export class ChangeVisibility extends Domain.Command("ChangeVisibility", { target, middleware,
  input: { visibility: Visibility }, events: [VisibilityChanged], rejects: [ArtifactNotFound] }) {}
export class DeleteArtifact extends Domain.Command("DeleteArtifact", { target, middleware, events: [ArtifactDeleted], rejects: [ArtifactNotFound] }) {}
// Artifact/Artifact.aggregate.ts
export const ArtifactState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Live", { ownerId: UserId, title: Title, kind: Kind, visibility: Visibility, latestVersion: Schema.Int }),
  Schema.TaggedStruct("Deleted", {}),                 // an id is never reused
])
type State = typeof ArtifactState.Type
const ownedBy = (s: State, id: ArtifactId, userId: UserId): Extract<State, { _tag: "Live" }> | ArtifactNotFound =>
  s._tag === "Live" && s.ownerId === userId ? s : new ArtifactNotFound({ id })
const tooLarge = (sizeBytes: number) =>
  sizeBytes > MAX_CONTENT_BYTES ? new ContentTooLarge({ maxBytes: MAX_CONTENT_BYTES, actualBytes: sizeBytes }) : undefined
export class Artifact extends Domain.Aggregate("Artifact", {
  id: ArtifactId, state: ArtifactState, initial: { _tag: "Absent" },
  commands: [CreateArtifact, PublishVersion, RenameArtifact, ChangeVisibility, DeleteArtifact],
  decide: {
    CreateArtifact: Effect.fn(function* (state, cmd, { id }) {
      if (state._tag !== "Absent") return yield* new ArtifactAlreadyExists({ id })
      const large = tooLarge(cmd.sizeBytes)
      if (large) return yield* large
      const { userId } = yield* CurrentActor
      return [
        new ArtifactCreated({ ownerId: userId, title: cmd.title, kind: cmd.kind, visibility: cmd.visibility }),
        new VersionPublished({ version: Version.make(1), sha256: cmd.sha256, sizeBytes: cmd.sizeBytes, source: cmd.source }),
      ]
    }),
    PublishVersion: Effect.fn(function* (state, cmd, { id }) {
      const live = ownedBy(state, id, (yield* CurrentActor).userId)
      if (live._tag !== "Live") return yield* live
      const large = tooLarge(cmd.sizeBytes)
      if (large) return yield* large
      const { sha256, sizeBytes, source } = cmd
      const published = new VersionPublished({ version: Version.make(live.latestVersion + 1), sha256, sizeBytes, source })
      return cmd.title !== null && cmd.title !== live.title ? [published, new ArtifactRenamed({ title: cmd.title })] : [published]
    }),
    // RenameArtifact, ChangeVisibility: ownedBy, then [] when nothing changes, else the one event. DeleteArtifact: ownedBy, then the event.
  },
  evolve: {
    ArtifactCreated: (_, { ownerId, title, kind, visibility }) => ({ _tag: "Live" as const, ownerId, title, kind, visibility, latestVersion: 0 }),
    VersionPublished: (s, e) => (s._tag === "Live" ? { ...s, latestVersion: e.version } : s),
    ArtifactRenamed: (s, e) => (s._tag === "Live" ? { ...s, title: e.title } : s),
    VisibilityChanged: (s, e) => (s._tag === "Live" ? { ...s, visibility: e.visibility } : s),
    ArtifactDeleted: () => ({ _tag: "Deleted" as const }),
  },
  reply: { CreateArtifact: (s) => ({ version: Version.make(s._tag === "Live" ? s.latestVersion : 1) }) /* PublishVersion: the same */ },
}) {}
// Artifact/ArtifactDetail.view.ts: the owner's view. It emits the artifact's events unchanged, so
// list(id, { where: { _tag: "VersionPublished" }, order: "desc" }) pages the history.
export const ArtifactHead = Schema.Struct({
  ownerId: UserId, title: Title, kind: Kind, visibility: Visibility, latestVersion: Schema.Int,
  createdAt: Schema.Int, updatedAt: Schema.Int,       // epoch millis, from the envelope's commit time
})
const millis = DateTime.toEpochMillis
export class ArtifactDetail extends Domain.View("ArtifactDetail", {
  from: [Artifact], key: Artifact, middleware: [Session], rejects: [ArtifactNotFound],
  state: Schema.NullOr(ArtifactHead), initial: null,
  evolve: {
    ArtifactCreated: (_, { ownerId, title, kind, visibility }, { at }) =>
      ({ ownerId, title, kind, visibility, latestVersion: 0, createdAt: millis(at), updatedAt: millis(at) }),
    VersionPublished: (v, e, { at }) => v && { ...v, latestVersion: e.version, updatedAt: millis(at) },
    ArtifactRenamed: (v, e, { at }) => v && { ...v, title: e.title, updatedAt: millis(at) },
    VisibilityChanged: (v, e, { at }) => v && { ...v, visibility: e.visibility, updatedAt: millis(at) },
    ArtifactDeleted: () => null,                      // deletes the view instance
  },
}) {}
// ArtifactDetailLive: validate fails with ArtifactNotFound unless `head?.ownerId === (yield* CurrentActor).userId`.
// Artifact/SharedArtifact.view.ts: what a link holder sees. No middleware, no owner, narrower events.
export class VersionShared extends Domain.Event("VersionShared", { version: Version, sha256: Sha256 }) {}
export class SharedArtifact extends Domain.View("SharedArtifact", {
  from: [Artifact], key: Artifact, rejects: [ArtifactNotFound],
  state: Schema.NullOr(Schema.Struct({ title: Title, kind: Kind, visibility: Visibility, latestVersion: Schema.Int, updatedAt: Schema.Int })),
  initial: null, evolve: { /* as ArtifactDetail, without ownerId and createdAt */ },
  events: [VersionShared], emit: { VersionPublished: (e) => new VersionShared({ version: e.version, sha256: e.sha256 }) },
}) {}
// SharedArtifactLive: validate fails with ArtifactNotFound unless `shared?.visibility === "link"`.
// Library/LibraryStore.ts: the port. D1 in apps/api; a memory implementation in this file for stories.
export const LibraryRow = Schema.Struct({ id: ArtifactId, ...ArtifactHead.fields })
export type LibraryChange =                           // seq: the event's place in its stream; a store applies it once
  | { readonly _tag: "Put"; readonly seq: number; readonly row: typeof LibraryRow.Type }
  | { readonly _tag: "Patch"; readonly seq: number; readonly id: ArtifactId; readonly at: number
      readonly set: Partial<Pick<typeof LibraryRow.Type, "title" | "visibility" | "latestVersion">> }
  | { readonly _tag: "Remove"; readonly seq: number; readonly id: ArtifactId }
/** @effect-expect-leaking RuntimeContext  (both methods need it: a binding resolves per call) */
export class LibraryStore extends Context.Service<LibraryStore, {
  readonly apply: (changes: ReadonlyArray<LibraryChange>) => Effect.Effect<void, never, RuntimeContext>
  readonly ownedBy: (ownerId: UserId, page: Domain.Query.PageRequest) => Effect.Effect<Domain.Query.Page<typeof LibraryRow.Type>, never, RuntimeContext>
}>()("Artifacts/LibraryStore") {}
// Library/Library.projection.ts: LibraryLive maps each event to one change (seq = envelope.seq) and calls store.apply
export class Library extends Domain.Projection("Library", {
  from: [Artifact], key: Artifact, on: [ArtifactCreated, VersionPublished, ArtifactRenamed, VisibilityChanged, ArtifactDeleted] }) {}
// Library/MyArtifacts.query.ts: takes no owner, so nobody lists another's. Keyset cursor "<updatedAt>:<id>", newest first.
export class MyArtifacts extends Domain.Query("MyArtifacts", { success: LibraryRow, paged: true, waitsFor: [Library], middleware: [Session] }) {}
// MyArtifactsLive: store.ownedBy((yield* CurrentActor).userId, page), with { take: { default: 50, max: 200 } }.
// Library/BlobStore.ts, BlobSweep.projection.ts: a deleted artifact's bytes leave R2. Removing twice is harmless.
export class BlobStore extends Context.Service<BlobStore, { readonly removeAll: (id: ArtifactId) => Effect.Effect<void, never, RuntimeContext> }>()("Artifacts/BlobStore") {}
export class BlobSweep extends Domain.Projection("BlobSweep", { from: [Artifact], key: Artifact, on: [ArtifactDeleted] }) {}
// OwnerApi.api.ts, ShareApi.api.ts, Artifacts.model.ts
export class OwnerApi extends Domain.Api("OwnerApi", { model: Artifacts, views: ["ArtifactDetail"], queries: ["MyArtifacts"],
  commands: ["CreateArtifact", "PublishVersion", "RenameArtifact", "ChangeVisibility", "DeleteArtifact"] }) {}
export class ShareApi extends Domain.Api("ShareApi", { model: Artifacts, commands: [], views: ["SharedArtifact"], queries: [] }) {}
export class Artifacts extends Domain.Model("Artifacts", {
  aggregates: [Artifact], views: [ArtifactDetail, SharedArtifact], projections: [Library, BlobSweep], queries: [MyArtifacts] }) {}
export const ArtifactsHandlers = Layer.mergeAll(ArtifactDetailLive, SharedArtifactLive, LibraryLive, BlobSweepLive, MyArtifactsLive)
```

## 5. Stories and tests

`packages/domain/test/Artifacts.story.test.ts`, with the memory `LibraryStore` and a recording `BlobStore`:
- `Domain.verify(Artifacts)` is `[]`.
- Create: `ArtifactCreated` and `VersionPublished{1}`, reply 1, the `ArtifactDetail` head with `clock`-controlled
  timestamps; a second create on the id is `ArtifactAlreadyExists`.
- Publish: versions 2 and 3 from state; a new title also records `ArtifactRenamed`, the same title does not.
  Rename and ChangeVisibility: the event, and nothing when nothing changes.
- Every command as another user, on an absent artifact and on a deleted one: `ArtifactNotFound`, nothing recorded.
  `sizeBytes = MAX_CONTENT_BYTES + 1` on create and on publish: `ContentTooLarge`.
- `SharedArtifact`: refused while private, readable after `link`, emits `VersionShared`, gone after delete.
  `MyArtifacts`: the owner's rows newest first, another user's left out, a second page, empty after delete.
- Delete: `ArtifactDeleted`, both views gone, `BlobStore.removeAll` called with the id.
- `Story.view` reads a view's state without its `validate`, so the refusals (`ArtifactDetail` for another user,
  `SharedArtifact` while private) and following a returned cursor run in the same file through
  `OwnerApi.clientInProcess` and `ShareApi.clientInProcess`, over `Domain.InMemory`.

`apps/api/test/PublicApi.test.ts`: the real public handlers over `Domain.InMemory`, the memory stores, a memory
`Blobs` and a fixed `CurrentUser`: the status table of smoke's artifact checks, without workerd.
`scripts/smoke.ts` stays the end-to-end proof; unit D3 adds four list checks to it.

## 6. `apps/api`

Deleted: `worker.ts`; `Artifacts.ts` (the D1 reads and the policy check); `Publisher.ts`, except `newArtifactId`,
`encode` and `store`, which move to `Blobs.ts`; `db/Db.ts` and the `@effect/sql-d1` dependency;
`packages/domain/src/Policy.ts` with its test. New drizzle-kit migration: drop `artifact_version`; rebuild
`artifact` without the foreign key to `user` and with `last_seq integer not null default 0` (C5). Existing dev rows
are dropped: no stage holds real data yet. If one does by then, stop and write an import.

```ts
// RuntimeEnv.ts: a class Worker's init also runs in Node while the stack is planned. There is no env there, and
// `import { env } from "cloudflare:workers"` cannot load. So env is a function, called only while serving.
export class RuntimeEnv extends Context.Service<RuntimeEnv, () => Cloudflare.Env>()("artifacts/RuntimeEnv") {}
// RuntimeEnv.layer: from Effect.serviceOption(WorkerEnvironment); the function throws when there is none.
// auth.ts: `getAuth(env)` takes env; `userOf` is today's fromSession and fromApiKey
export const userOf: (env: Cloudflare.Env, headers: Headers) => Promise<User | string>
// Session.ts
export const SessionLive: Layer.Layer<Session, never, RuntimeEnv>          // userOf(headers) -> CurrentActor, or Unauthorized
export const actingAs = (userId: UserId) => Layer.succeed(Session, (effect) => Effect.provideService(effect, CurrentActor, { userId }))
// Hosting.ts: the one place a platform is chosen
export const hostArtifacts = <A, E, R>(platform: Layer.Layer<A, E, R>) =>
  SessionLive.pipe(
    Layer.provideMerge(Artifacts.layer(ArtifactsHandlers)),
    Layer.provide(Layer.mergeAll(D1LibraryStore, R2BlobStore)),
    Layer.provideMerge(Layer.mergeAll(RuntimeEnv.layer, Blobs.layer)),
    Layer.provide(platform),
  )
// ApiWorker.ts. apiFetch routes /api/auth/* to Better Auth and the rest to HttpRouter.toHttpEffect(HttpApiBuilder.layer(Api)
// + the handler groups + AuthenticationLive + Http.Platform), with the hosted model's context captured once at init.
export default class ApiWorker extends Cloudflare.Worker<ApiWorker>()("Api", apiProps,
  Effect.gen(function* () { return { fetch: yield* apiFetch } }).pipe(Effect.provide(hostArtifacts(DomainCloudflare.layerDurableObjects()))),
) {}

// handlers/artifacts.ts (`Http.*` is the contract)
const owner = Effect.gen(function* () {               // per request, inside Effect.scoped
  const user = yield* Http.CurrentUser
  return yield* OwnerApi.clientInProcess.pipe(Effect.provide(actingAs(user.id)))
})
create: Effect.fn(function* ({ payload }) {
  const bytes = yield* encode(payload.content)                         // Http.ContentTooLarge, before anything is stored
  const domain = yield* owner
  const id = newArtifactId()
  const blob = yield* blobs.put(id, payload.kind, bytes)               // R2, then { sha256, sizeBytes }
  const receipt = yield* domain.CreateArtifact(id, { ...blob, title: payload.title, kind: payload.kind,
    visibility: payload.visibility ?? "private", source: payload.source ?? null }).pipe(Effect.orDie)
  yield* Library.caughtUp(receipt).pipe(Effect.orDie)                  // the list sees it before we answer
  return yield* ownerView(domain, id, { atLeast: receipt })
}, Effect.scoped),
```

- `ownerView(domain, id, { version?, atLeast? })`: `ArtifactDetail.get`, then every page of `ArtifactDetail.list`
  filtered to `VersionPublished`, newest first; maps to `Http.ArtifactView` and signs the content link. A domain
  `ArtifactNotFound` or a `null` head becomes `Http.ArtifactNotFound`.
- `publishVersion`: `encode`; `ArtifactDetail.get` (authorizes before a byte is stored); `blobs.put`;
  `PublishVersion`; `Library.caughtUp`; `ownerView` at the replied version. `update`: `RenameArtifact` and/or
  `ChangeVisibility`, then `ownerView` with the last receipt.
- `remove`: `DeleteArtifact`; `BlobSweep.caughtUp` and `Library.caughtUp`; a last `ArtifactDetail.get` with
  `atLeast`. 204 then means gone from R2, the list and the view. `list`: `MyArtifacts({}, { take: 200 })`.
- `share.get`: `ShareApi.clientInProcess`, `SharedArtifact.get`, then `list` with `where: { version }` for the
  digest, or `Http.VersionNotFound`. `me` and `config` are unchanged.

## 7. `alchemy.run.ts`

`ci/e2e-deploy` also edits this file (a PR preview comment after `web`); rebase onto it.

```ts
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import ApiWorker from "./apps/api/src/ApiWorker.ts"
import { Content } from "./apps/api/src/Resources.ts"
// providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers(), DomainCloudflare.providers())
const content = yield* Content      // today's Worker, declared in Resources.ts so apiProps can read its url
const api = yield* ApiWorker        // replaces Cloudflare.Worker("Api", { main: "./apps/api/src/worker.ts", env })
const web = yield* Cloudflare.Website.Vite("Web", { /* unchanged */ env: { API: api } })
```

`Resources.ts` holds `Db`, `Bucket`, `AuthSecret`, `SigningKey` and `Content` as module-scope resources, and
`apiProps`: an Effect returning `{ main: import.meta.url, workersDev: false, dev: { port: 8788, strictPort: true },
compatibility: { flags: ["nodejs_compat"] }, env }` with exactly today's `env` keys (it reads `Stack` and
`AlchemyContext` for the stage-dependent ones). No Durable Object binding is written by hand. Catalog: add
`"@alchemy.run/domain": 2.0.0-beta.87`; it moves with the other `@alchemy.run/*` pins.

## 8. What stays

Better Auth 1.7.29 with Drizzle on D1, its API-key plugin, rate limit, sign-up policy and `/api/auth/*` routes; the
auth tables, with drizzle-kit the only migration author; R2 and the key `artifacts/<id>/<sha256>`; `ContentUrl.ts`,
the content Worker and its headers; the web front-door; the frozen `Api.ts`; `scripts/smoke.ts`; ports 8787-8789;
the per-stage config of plan.md §7.

## 9. Definition of done

- `scripts/smoke.ts` as on `main` passes 22 of 22 under `alchemy dev` with an empty HOME and no Cloudflare env.
- `git diff main -- packages/domain/src/Api.ts` shows only value schemas replaced by re-exports;
  `packages/domain/test/Api.test.ts` passes untouched.
- `Domain.verify(Artifacts)` is `[]`; every story of §5 is green.
- `vp run check` and `vp test` exit 0; `vp run -r build` builds; the migration drift check of plan.md §8 is clean.
- `rg "cloudflare:workers|artifact_version" apps/api/src` finds nothing.

## 10. Build sequence

Each unit is done when its checks pass as written; a check that cannot run is reported as not run.

- **D0. Value schemas out of `Api.ts` (its own PR).** `User.id.ts`, `Artifact/Artifact.id.ts`, `Artifact/Content.ts`;
  `Api.ts` imports and re-exports them; `package.json` gains `"./*": "./src/*.ts"`. Checks: `vp run check` and
  `vp test` pass with no test edited; the web branch rebases without a conflict.
- **D1. The model and its stories (only `packages/domain`).** First step: one command, the aggregate and one story
  pass `vp run check` (unverified); if a lint rule has to be turned off, report before writing the rest. Checks:
  the stories of §5 are green under `vp test`; `Domain.verify(Artifacts)` is `[]`.
- **D2a. Host the api as a class Worker, behaviour unchanged.** `ApiWorker.ts`, `Resources.ts`, `RuntimeEnv.ts`,
  `getAuth(env)`, the stack. `Publisher` and `Artifacts` keep their SQL and read `env` through `RuntimeEnv`. First
  step: `Stack` and `AlchemyContext` resolve inside `apiProps` (unverified). Checks: `alchemy dev` boots with an
  empty HOME; smoke 22 of 22; `rg "cloudflare:workers" apps/api/src` finds nothing.
- **D2b. Publish through the model.** `Hosting.ts`, `Session.ts`, `Blobs.ts`, `D1LibraryStore.ts`, the handlers of
  §6, the migration; delete what §6 lists. Checks: the plan output lists `Api/Artifacts.ArtifactAggregate` and the
  view and projection classes; smoke 22 of 22 with `scripts/smoke.ts` unchanged; the other lines of §9.
- **D3. What the smoke does not cover.** `apps/api/test/PublicApi.test.ts`, and four list checks added to smoke: a
  new artifact is first in `GET /api/artifacts`; a rename and a visibility change show there; a second user's list
  does not hold it; it is gone after delete. Checks: `vp test` green; smoke 26 of 26.
- **D4. Docs.** AGENTS.md layout (`packages/domain` holds the model and the contract; `apps/api` hosts it), the
  notes of §11 in plan.md, ADR 0002.
- Optional, each its own decision. **D5**: live refresh in the web app (mount `OwnerApi` at `/api/domain`; first
  check: a WebSocket upgrade passes the front-door and a browser receives a pushed version). **D6**: MCP (a
  hand-written publish tool; protocol support in real clients is still unverified).

Order: D0 → D1 → D2a → D2b → D3 → D4. D0 and D1 touch nothing the in-flight web and CI branches touch. D2a and D2b
touch `apps/api` and `alchemy.run.ts`; land them after `ci/e2e-deploy`, or rebase over it.

## 11. What this supersedes

- plan.md §2: the `apps/api` and `packages/domain` file lists (§3 here). §5: `Policy.ts`; access is decided in the
  aggregate's `decide` and in each view's `validate`. §3: `@effect/sql-d1` joins "Not used".
- plan.md §6: `artifact_version` is gone and `artifact` is a projection's table; "R2 first, then one batch" becomes
  R2 first, then one command; S6 no longer applies.
- plan.md §7 and S3: the api Worker is a class with its resources in `Resources.ts`, and the api no longer imports
  `env` from `cloudflare:workers`.
- ADR 0001, first bullet. Its reason ("no long-lived per-entity state … four Durable Object classes … for
  nothing") no longer holds: each artifact is now a Durable Object. Proposed ADR 0002: "The domain model is hosted
  on Cloudflare-native Durable Objects. Effect Cluster hosting was tried on 2.0.0-beta.87 and deferred: it does not
  load under Node (C1), its pool Worker cannot be given the D1 and R2 bindings our projections need (C3), and it
  serves no live reads (C4). Revisit when all three are fixed upstream; the change is the platform Layer in
  `apps/api/src/Hosting.ts`, and existing data would need an export." The MCP and `oAuthProxy` bullets stand.

## 12. Risks

- **A beta, eventually consistent write path.** A write that commits while its view or projection does not catch up
  in time answers 500 although it happened; a client that retries a create then makes a second artifact. Commands
  accept a `commandId`; exposing it as an idempotency key is a contract change, left for later.
- **Deploy is unproven.** DO classes and the deploy-time backfill ran only locally; the first deploy (plan.md U4)
  must pass the smoke on a `pr-<n>` stage before prod. Without `DomainCloudflare.providers()` it fails.
- **Schema changes are now event changes.** Events are kept forever: changing what a view computes means bumping
  its `version`, and an event's shape may only change compatibly.
- **Orphaned bytes and deleted users.** A put whose create never commits lies under an id no sweep visits. Deleting
  a user no longer cascades to their artifacts; there is no account deletion today.

## 13. As built

Verified while building D2a to D4, under `alchemy dev` with an empty HOME and no Cloudflare env:

- `Stack` and `AlchemyContext` resolve inside `apiProps` at plan time. workerd evaluates the props Effect again at
  isolate init, where `Stack` exists and `AlchemyContext` does not (`Service not found: alchemy/Context`). So
  `apiProps` reads `AlchemyContext` with `Effect.serviceOption`. The env the Worker serves is the planned one: a local
  boot as stage `prod` served `github` mode with its secrets bound.
- `main` comes from `ApiWorker.ts` (`import.meta.url` in `Resources.ts` names `Resources.ts`), so `apiProps` returns
  every prop except `main`.
- The drizzle form of the store SQL runs (`D1LibraryStore.ts`, `drizzle-orm/d1`).
- drizzle-kit rebuilds `artifact` to drop the foreign key, and the rebuild copies rows. A second, custom drizzle-kit
  migration (`drop_pre_model_rows`) deletes them, as §6 asks. Both apply on a fresh stage, and on a copy of the
  init schema holding old rows with foreign keys enforced inside a transaction.
- `hostArtifacts` provides `RuntimeEnv` to `Blobs.layer` (`Layer.provideMerge`); `Layer.mergeAll` as written in §6
  leaves `Blobs.layer` without it.
- The root `tsconfig.json` now includes the api sources through `alchemy.run.ts`, so it adds
  `@cloudflare/workers-types`. Its `URL` clashes with Node's in `scripts/smoke.ts`, which has its own
  `scripts/tsconfig.json`.
- `apps/api/test/PublicApi.test.ts` puts a map behind `RuntimeEnv`'s `BUCKET` instead of a memory `Blobs`, so the
  real `Blobs` and `R2BlobStore` run, and a bearer token names the user.

Still not verified: `alchemy deploy` of the Durable Object classes and the backfill (needs an account); the
`PRAGMA foreign_keys=OFF` line of the rebuild on remote D1; D5 and D6.
