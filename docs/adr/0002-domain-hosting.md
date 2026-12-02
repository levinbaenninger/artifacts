# 0002. Host the domain model on Cloudflare-native Durable Objects

Date: 2026-12-02. Status: accepted. Supersedes the first bullet of [0001](0001-scope.md).

## Context

The backend follows `@alchemy.run/domain` ([plan-domain.md](../plan-domain.md)). The user asked for Effect Cluster
"if it makes sense". The package hosts a model on one of three platforms, each one Layer: Cloudflare-native Durable
Objects, Rivet, or Effect Cluster. Both Cloudflare options were spiked on 2.0.0-beta.87 under `alchemy dev`; the
evidence is in [research/domain-spike-evidence.md](../research/domain-spike-evidence.md).

ADR 0001 ruled out Effect Cluster because the app had "no long-lived per-entity state". That no longer holds: each
artifact is now an aggregate with its own Durable Object.

## Decision

Host the model on Cloudflare-native Durable Objects: `hostArtifacts(DomainCloudflare.layerDurableObjects())` in
`apps/api/src/Hosting.ts`. Effect Cluster is deferred, for three reasons seen in the spike:

- **C1.** It does not load under Node as installed. `alchemy/Runtime/Bootstrap` is exported as a `.ts` file inside
  `node_modules`, and Node refuses to strip types there.
- **C3.** Its handlers cannot reach D1 or R2. Projections run in a separate pool Worker whose env holds only
  `CLUSTER_*` and `ALCHEMY_*` keys, and whose props are fixed in the package's source. The `Library` projection
  writes D1 and `BlobSweep` deletes from R2, so smoke failed 12 of 22 checks on that host.
- **C4.** It serves no live reads. `watch` over WebSocket fails (`Not an upgradeable ServerRequest`), and a view read
  right after a command returned `ArtifactNotFound` because the view had not applied it yet.

Effect Cluster would also add a second Worker, a gateway hop per call, a per-minute cron and `@effect/sql-pg`.

## Consequences

- The api Worker declares one Durable Object class per aggregate, view and projection, plus the backfill workflow.
  The stack registers `DomainCloudflare.providers()`; without it a deploy fails with no provider for
  `Cloudflare.Domain.Backfill`.
- One object per artifact handles its commands one at a time, so versions are numbered without the D1 batch SQL.
- D1 keeps the auth tables and the `Library` projection's `artifact` table. R2 keeps the bytes.

## Revisit

Revisit when C1, C3 and C4 are fixed upstream. The change is the platform Layer passed to `hostArtifacts` in
`apps/api/src/Hosting.ts`. Events recorded on Durable Objects do not move by themselves: switching a stage that
holds data needs an export of its events first.
