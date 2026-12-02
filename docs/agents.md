# Publishing artifacts from an agent

An artifact is one HTML page or one Markdown document with a version history. Any agent that can run a shell
command can publish one: with the `artifacts` CLI, or with `curl` and an API key. The owner views every version at
`{url}/a/{id}`. A link-visible artifact is also readable by anyone at `{url}/s/{id}`.

## Get a key

1. Sign in to the web app.
2. Open `{url}/settings/keys` and create a key. It starts with `art_` and is shown once.
3. Give the agent the web URL and the key as environment variables:

```sh
export ARTIFACTS_URL=https://artifacts.example.com   # the web URL, no /api
export ARTIFACTS_TOKEN=art_...
```

## Install the CLI

The host serves the CLI as one file that needs Node 22.7 or later and nothing else. Download it from the host itself:

```sh
mkdir -p ~/.local/bin
curl -fsSL "$ARTIFACTS_URL/cli/artifacts.mjs" -o ~/.local/bin/artifacts && chmod +x ~/.local/bin/artifacts
```

If `~/.local/bin` isn't on `PATH`, run it as `node ~/.local/bin/artifacts`. To skip the install, use the curl recipe
below.

## Publish with the CLI

`ARTIFACTS_URL` and `ARTIFACTS_TOKEN` are enough. To store them instead, run `artifacts login`, which reads the key
from stdin or a prompt, checks it, and writes `~/.config/artifacts/config.json` with mode 0600
(`$XDG_CONFIG_HOME/artifacts/config.json` when that is set). The environment variables win over the file. The saved
key goes only to the origin it was saved for: with `ARTIFACTS_URL` set to another host, set `ARTIFACTS_TOKEN` too.

```sh
artifacts publish report.html --json                 # create; prints id, version and URLs
artifacts publish report.html --id <id> --json       # new version of an existing artifact
cat notes.md | artifacts publish - --kind markdown   # from stdin
artifacts publish report.html --visibility link      # anyone with the share URL can read it
artifacts list --json
artifacts open <id> --print
printf %s "$ARTIFACTS_TOKEN" | artifacts login --url "$ARTIFACTS_URL"
```

| command | what it does |
| --- | --- |
| `publish <file> [--id <id>] [--title <t>] [--kind html\|markdown] [--visibility private\|link] [--source <s>] [--json]` | Without `--id`, creates an artifact. With `--id`, publishes a new version of it. `-` reads stdin. |
| `list [--json]` | Your artifacts, newest first. |
| `open <id> [--print]` | Opens `{url}/a/{id}` in the browser, or only prints it. |
| `login [--url <url>]` | Checks a key and stores it with the URL. |

Defaults for `publish`:

- `--kind`: `markdown` for `.md` and `.markdown` files, else `html`. Stdin is `html` unless you pass `--kind`. The
  kind is fixed when the artifact is created.
- `--title`: the HTML `<title>`, else the first Markdown `#` heading, else the file name (`Untitled` for stdin). With
  `--id`, the stored title changes only when you pass `--title` or the content has a title.
- `--visibility`: new artifacts are `private`. With `--id`, the CLI changes the visibility after publishing.
- `--source`: free text up to 64 characters, saved with the version. Use your agent's name, such as `claude-code` or
  `codex`.

`publish --json` prints one object:

```json
{
  "id": "k3j9x0c2m4n5p6q7",
  "version": 1,
  "title": "Quarterly report",
  "kind": "html",
  "visibility": "private",
  "url": "https://artifacts.example.com/a/k3j9x0c2m4n5p6q7",
  "shareUrl": null
}
```

`shareUrl` is `{url}/s/{id}` when the visibility is `link`. Keep the `id` to publish later versions.

On failure the CLI prints `error: <Tag> (<status>): <detail>` to stderr and exits 1. For example:
`error: Unauthorized (401): invalid api key: INVALID_API_KEY`.

## Publish with curl

This recipe needs `curl` and `jq`, and it publishes `report.html`. `jq` builds the JSON body, so quotes and newlines
in the file are safe.

```sh
jq -n --rawfile content report.html '{title: "Report", kind: "html", content: $content}' |
  curl -sS --fail-with-body -X POST "$ARTIFACTS_URL/api/artifacts" \
    -H "Authorization: Bearer $ARTIFACTS_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @-
```

The response is `201` with an `ArtifactView`: `artifact.id`, `artifact.latestVersion`, the `versions` list, and a
short-lived signed `content.url`. Don't store `content.url`. The owner URL is `$ARTIFACTS_URL/a/<artifact.id>`.

Other calls, all with the same `Authorization` header:

| call | body | result |
| --- | --- | --- |
| `POST /api/artifacts` | `{ title, kind: "html" \| "markdown", content, visibility?, source? }` | `201` new artifact, version 1 |
| `POST /api/artifacts/{id}/versions` | `{ content, title?, source? }` | `201` next version |
| `PATCH /api/artifacts/{id}` | `{ title?, visibility?: "private" \| "link" }` | `200` |
| `GET /api/artifacts` | none | `200` your artifacts, newest first, at most 200 |
| `GET /api/artifacts/{id}?version=<n>` | none | `200` one artifact, its versions and a content URL |
| `DELETE /api/artifacts/{id}` | none | `204` |
| `GET /api/me` | none | `200` the key's owner: `{ id, email, name, via }` |

Errors are JSON with a `_tag`:

| status | `_tag` | meaning |
| --- | --- | --- |
| 400 | none (empty body) | The body or a parameter failed validation, such as an empty title or a bad id. |
| 401 | `Unauthorized` | The key is missing, wrong, or revoked. |
| 404 | `ArtifactNotFound` | No such artifact, or it isn't yours. |
| 409 | `PublishConflict` | A concurrent publish won. Retry. |
| 413 | `ContentTooLarge` | `content` is over 5 MiB of UTF-8. |

## What the page can do

Content is served from a separate origin inside a sandbox (`allow-scripts allow-popups allow-forms allow-modals`).

- Scripts run. Inline CSS and JavaScript work, and so do scripts and styles from public CDNs.
- The page has an opaque origin, so it can't read cookies, `localStorage`, or the app's session.
- Markdown is rendered to HTML on the server.
- Each publish is one self-contained file. Inline images as `data:` URLs or link to public URLs.
