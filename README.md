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

Run the whole stack locally (web on http://localhost:8787, api on 8788, content on 8789). It needs no Cloudflare
account; state stays in `.alchemy/`.

```sh
pnpm dev                                   # alchemy dev
pnpm smoke                                 # end-to-end checks against http://localhost:8787
```

## Deploy

GitHub Actions deploys `main` to the stage `prod` and every same-repo PR to a preview stage `pr-<n>`, with the
preview URL in a PR comment. Closing the PR destroys the preview. Deploys stay off until you do the one-time setup in
[docs/deploy.md](docs/deploy.md): a Cloudflare API token, the state store, a GitHub OAuth app, and a few repository
secrets and variables.
