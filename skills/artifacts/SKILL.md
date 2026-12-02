---
name: artifacts
description: Publish an HTML page or a Markdown document as a hosted, versioned artifact and share its link. Use when the user asks to publish, host, share, or "make an artifact" of a report, page, dashboard, diagram, or doc, or to update an artifact they already have by its id.
---

# Artifacts

An artifact is one self-contained HTML page or one Markdown document on the user's artifacts host. Each publish adds
a version. The owner sees it at `{url}/a/{id}`. A link-visible artifact is also readable by anyone at `{url}/s/{id}`.

## When to use

- The user wants a page, report, chart, or document they can open in a browser or send to someone.
- The user gives an artifact id, or you published one earlier in this session, and the content changed.

Don't use it for files that belong in the user's repository.

## Check the setup

The CLI and `curl` both need the host's web URL and an API key that starts with `art_`.

If `artifacts` isn't on `PATH`, download it from the host. It is one file and needs Node 22.7 or later:

```sh
mkdir -p ~/.local/bin
curl -fsSL "$ARTIFACTS_URL/cli/artifacts.mjs" -o ~/.local/bin/artifacts && chmod +x ~/.local/bin/artifacts
```

If `~/.local/bin` isn't on `PATH` either, run it as `node ~/.local/bin/artifacts`. Never run it through `npx`: the
CLI is not published to npm.

1. Check that `ARTIFACTS_URL` and `ARTIFACTS_TOKEN` are set, or that `artifacts list` succeeds.
2. If neither works, ask the user for the URL and for a key from `{url}/settings/keys`. Then store them:

```sh
printf %s "$KEY" | artifacts login --url "$URL"
```

Never print the key or write it into a file in the repository.

## Publish a new artifact

Write the content to a file first. Then publish it and read the JSON result:

```sh
artifacts publish report.html --source <your agent name> --json
```

The result has `id`, `version`, `title`, `kind`, `visibility`, `url`, and `shareUrl`. Give the user the `url`. Keep
the `id` for later versions.

- The kind comes from the extension: `.md` and `.markdown` are Markdown, anything else is HTML. For stdin
  (`publish -`), pass `--kind markdown` for Markdown.
- The title comes from the HTML `<title>` or the first Markdown `#` heading. Pass `--title` to set it.
- Make HTML self-contained. Inline the CSS, the JavaScript, and the images (as `data:` URLs), or load them from
  public URLs. The page runs in a sandbox with an opaque origin, so cookies and `localStorage` are not available.
- Content is limited to 5 MiB of UTF-8.

## Update an existing artifact

Publish to the same id. This adds a version and keeps the history:

```sh
artifacts publish report.html --id <id> --source <your agent name> --json
```

The kind can't change after creation. The title changes only when you pass `--title` or the new content has a
title.

## Share it

New artifacts are private. To let anyone with the link read it, publish with `--visibility link`, or add the flag to
an update:

```sh
artifacts publish report.html --id <id> --visibility link --json
```

Give the user the `shareUrl` from the result. Use `--visibility private` to turn sharing off again.

## Without the CLI

Use `curl` and `jq` when Node isn't available:

```sh
jq -n --rawfile content report.html '{title: "Report", kind: "html", content: $content}' |
  curl -sS --fail-with-body -X POST "$ARTIFACTS_URL/api/artifacts" \
    -H "Authorization: Bearer $ARTIFACTS_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @-
```

For a new version, send `{content, title?, source?}` to `POST $ARTIFACTS_URL/api/artifacts/<id>/versions`. To
share, send `{"visibility": "link"}` to `PATCH $ARTIFACTS_URL/api/artifacts/<id>`. The full reference is
`$ARTIFACTS_URL/llms.txt`.

## Errors

The CLI prints `error: <Tag> (<status>): <detail>` and exits 1.

- `Unauthorized (401)`: the key is missing, wrong, or revoked. Ask the user for a new key.
- `ArtifactNotFound (404)`: the id is wrong or the artifact belongs to someone else. Publish without `--id` to start
  a new artifact.
- `ContentTooLarge (413)`: shrink the content below 5 MiB.
- `PublishConflict (409)`: another publish to the same artifact won. Publish again.
