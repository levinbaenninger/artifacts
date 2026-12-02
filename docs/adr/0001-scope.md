# 0001. Scope of v1

Date: 2026-12-02. Status: accepted. The first bullet is superseded by [0002](0002-domain-hosting.md).

## Context

v1 is a CRUD app: publish, list, view, version and share artifacts. The research in `docs/research/` looked at three
pieces of extra machinery for it.

## Decision

- **No Effect Cluster.** The app has no long-lived per-entity state, sharding or durable workflows; on Cloudflare,
  Cluster adds four Durable Object classes and an experimental package for nothing
  ([effect-backend.md §5](research/effect-backend.md)).
- **No MCP server in v1.** Only MCP protocol `2026-07-28` is stateless, and which clients speak it is unverified. The
  HTTP API, the CLI and the agent doc are the publish paths ([effect-backend.md §6](research/effect-backend.md)).
- **No `oAuthProxy`.** It needs one secret shared by prod and every preview, and that secret can mint prod sessions.
  Previews use email and password with an allow-list; GitHub OAuth is prod only ([plan.md](plan.md) S4).

## Consequences

Each can be added later without changing the `packages/domain` contract. MCP would sit behind API-key auth beside
the HTTP API.
