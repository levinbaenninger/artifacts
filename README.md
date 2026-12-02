# artifacts

A self-hosted place for agent output. Any agent (Claude Code, Codex, a curl script) publishes an HTML page or a
Markdown document with an API key. You see every artifact and its version history, and share one through a link.
Content is served from a separate, sandboxed origin.

Status: under construction. The plan is in [docs/plan.md](docs/plan.md).

## Development

Requires [Vite+](https://viteplus.dev) (`vp`).

```sh
vp install
vp run check
vp test
```

Running the stack locally (`alchemy dev`) arrives with the api and web apps.
