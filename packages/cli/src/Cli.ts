import { Api, Artifact, ArtifactId, ArtifactView, Kind, Source, Title, Visibility } from "@artifacts/domain"
import { Console, Data, Effect, FileSystem, Option, Path, Redacted, Schema, Stdio, Stream } from "effect"
import { Argument, CliError, Command, Flag, Prompt } from "effect/cli"
import { HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { loadSettings, loadUrl, NotLoggedIn, normalizeUrl, saveSettings, type Settings } from "./Settings.ts"

export class EmptyInput extends Data.TaggedError("EmptyInput")<{ readonly message: string }> {}
export class BrowserFailed extends Data.TaggedError("BrowserFailed")<{ readonly message: string }> {}

const makeClient = (settings: Settings) =>
  HttpApiClient.make(Api, {
    baseUrl: settings.url,
    transformClient: HttpClient.mapRequest(HttpClientRequest.bearerToken(Redacted.value(settings.token))),
  })

const artifactUrl = (url: string, id: ArtifactId) => `${url}/a/${id}`
const shareUrl = (url: string, artifact: Artifact) =>
  artifact.visibility === "link" ? `${url}/s/${artifact.id}` : null

const readStdin = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  return yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)
})

/** Keys are single-line; a trailing newline from `echo` or a pipe is not part of the key. */
const readToken = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const token = (yield* stdio.stdinIsTerminal)
    ? Redacted.value(yield* Prompt.run(Prompt.Password({ message: "Paste an API key from /settings/keys" })))
    : yield* readStdin
  if (token.trim() === "") return yield* new EmptyInput({ message: "no API key on stdin" })
  return Redacted.make(token.trim())
})

const login = Command.make(
  "login",
  {
    url: Flag.String("url").pipe(
      Flag.withDescription("Web URL of the artifacts host, e.g. https://artifacts.example.com"),
      Flag.optional,
    ),
  },
  Effect.fn("login")(function* ({ url }) {
    const resolved = Option.isSome(url) ? Option.some(yield* normalizeUrl(url.value)) : yield* loadUrl
    if (Option.isNone(resolved)) return yield* new NotLoggedIn({ message: "pass --url <web url>" })
    const settings = { url: resolved.value, token: yield* readToken }
    const client = yield* makeClient(settings)
    const me = yield* client.account.me()
    const file = yield* saveSettings(settings)
    yield* Console.log(`Logged in to ${settings.url} as ${me.email}. Key saved to ${file}`)
  }),
).pipe(
  Command.withDescription("Store an API key. Reads the key from stdin when piped, else prompts."),
  Command.withExamples([
    { command: "artifacts login --url https://artifacts.example.com", description: "Paste a key at the prompt" },
    { command: 'printf %s "$KEY" | artifacts login --url http://localhost:8787', description: "Key from stdin" },
  ]),
)

const kindFromPath = (file: string): Kind => (/\.(md|markdown)$/i.test(file) ? "markdown" : "html")

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }
const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (!name.startsWith("#")) return entities[name.toLowerCase()] ?? entity
    const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })

/** `<title>` for HTML, the first `#` heading for Markdown. */
const titleFromContent = (kind: Kind, content: string): Option.Option<string> => {
  const match = kind === "html" ? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(content) : /^#\s+(.+)$/m.exec(content)
  const title = decodeEntities(match?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
  return title === "" ? Option.none() : Option.some(title)
}

const publish = Command.make(
  "publish",
  {
    file: Argument.String("file").pipe(Argument.withDescription("HTML or Markdown file, or - for stdin")),
    id: Flag.String("id").pipe(
      Flag.withSchema(ArtifactId),
      Flag.withDescription("Publish a new version of this artifact instead of creating one"),
      Flag.optional,
    ),
    title: Flag.String("title").pipe(
      Flag.withSchema(Title),
      Flag.withDescription("Default: the HTML <title>, the first Markdown heading, or the file name"),
      Flag.optional,
    ),
    kind: Flag.Literals("kind", Kind.literals).pipe(
      Flag.withDescription("Default: markdown for .md and .markdown, else html. Fixed at creation."),
      Flag.optional,
    ),
    visibility: Flag.Literals("visibility", Visibility.literals).pipe(
      Flag.withDescription("private (default for new artifacts) or link (anyone with the share URL)"),
      Flag.optional,
    ),
    source: Flag.String("source").pipe(
      Flag.withSchema(Source),
      Flag.withDescription("Who published this version, e.g. claude-code or codex"),
      Flag.optional,
    ),
    json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Print the result as JSON")),
  },
  Effect.fn("publish")(function* (input) {
    const settings = yield* loadSettings
    const client = yield* makeClient(settings)
    const content =
      input.file === "-" ? yield* readStdin : yield* (yield* FileSystem.FileSystem).readFileString(input.file)
    const kind = Option.getOrElse(input.kind, () => kindFromPath(input.file))
    const title = Option.orElse(input.title, () => titleFromContent(kind, content))
    const source = Option.getOrUndefined(input.source)
    let view: ArtifactView
    if (Option.isNone(input.id)) {
      const fallback = input.file === "-" ? "Untitled" : (yield* Path.Path).basename(input.file)
      view = yield* client.artifacts.create({
        payload: {
          title: Option.getOrElse(title, () => fallback),
          kind,
          content,
          ...(Option.isSome(input.visibility) ? { visibility: input.visibility.value } : {}),
          ...(source === undefined ? {} : { source }),
        },
      })
    } else {
      // A new version keeps the stored title unless --title is given or the content names one.
      const id = input.id.value
      view = yield* client.artifacts.publishVersion({
        params: { id },
        payload: {
          content,
          ...(Option.isSome(title) ? { title: title.value } : {}),
          ...(source === undefined ? {} : { source }),
        },
      })
      if (Option.isSome(input.visibility) && input.visibility.value !== view.artifact.visibility) {
        view = yield* client.artifacts.update({ params: { id }, payload: { visibility: input.visibility.value } })
      }
      if (view.artifact.kind !== kind && (Option.isSome(input.kind) || input.file !== "-")) {
        yield* Console.error(`warning: ${id} is ${view.artifact.kind}; the kind is fixed at creation, not ${kind}`)
      }
    }
    const { artifact } = view
    const result = {
      id: artifact.id,
      version: view.content.version,
      title: artifact.title,
      kind: artifact.kind,
      visibility: artifact.visibility,
      url: artifactUrl(settings.url, artifact.id),
      shareUrl: shareUrl(settings.url, artifact),
    }
    if (input.json) return yield* Console.log(JSON.stringify(result, null, 2))
    yield* Console.log(
      [
        `id       ${result.id}`,
        `version  ${result.version}`,
        `url      ${result.url}`,
        ...(result.shareUrl === null ? [] : [`share    ${result.shareUrl}`]),
      ].join("\n"),
    )
  }),
).pipe(
  Command.withDescription("Create an artifact, or with --id publish a new version of one"),
  Command.withExamples([
    { command: "artifacts publish report.html", description: "Create a private HTML artifact" },
    { command: "artifacts publish notes.md --id abcd1234efgh5678", description: "Publish version 2" },
    { command: "cat page.html | artifacts publish - --visibility link --json", description: "From stdin" },
  ]),
)

const isoDate = (millis: number) => new Date(millis).toISOString().replace(/\.\d{3}Z$/, "Z")

const list = Command.make(
  "list",
  { json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Print the artifacts as JSON")) },
  Effect.fn("list")(function* ({ json }) {
    const settings = yield* loadSettings
    const client = yield* makeClient(settings)
    const artifacts = yield* client.artifacts.list()
    if (json) {
      const rows = artifacts.map((artifact) => ({
        ...Schema.encodeSync(Artifact)(artifact),
        url: artifactUrl(settings.url, artifact.id),
        shareUrl: shareUrl(settings.url, artifact),
      }))
      return yield* Console.log(JSON.stringify(rows, null, 2))
    }
    const rows = [
      ["ID", "TITLE", "KIND", "VISIBILITY", "VERSION", "UPDATED"],
      ...artifacts.map((a) => [a.id, a.title, a.kind, a.visibility, `${a.latestVersion}`, isoDate(a.updatedAt)]),
    ]
    const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)))
    yield* Console.log(
      rows
        .map((row) =>
          row
            .map((cell, i) => cell.padEnd(widths[i]!))
            .join("  ")
            .trimEnd(),
        )
        .join("\n"),
    )
  }),
).pipe(Command.withDescription("List your artifacts, newest first"))

const opener = (url: string) =>
  process.platform === "darwin"
    ? ChildProcess.make("open", [url])
    : process.platform === "win32"
      ? ChildProcess.make("cmd", ["/c", "start", "", url])
      : ChildProcess.make("xdg-open", [url])

const open = Command.make(
  "open",
  {
    id: Argument.String("id").pipe(Argument.withSchema(ArtifactId), Argument.withDescription("Artifact id")),
    print: Flag.Boolean("print").pipe(Flag.withDefault(false), Flag.withDescription("Only print the URL")),
  },
  Effect.fn("open")(function* ({ id, print }) {
    const url = yield* loadUrl
    if (Option.isNone(url)) {
      return yield* new NotLoggedIn({ message: "run `artifacts login --url <url>`, or set ARTIFACTS_URL" })
    }
    const target = artifactUrl(url.value, id)
    yield* Console.log(target)
    if (print) return
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const code = yield* spawner.exitCode(opener(target))
    if (code !== 0) return yield* new BrowserFailed({ message: `could not open a browser (exit ${code})` })
  }),
).pipe(Command.withDescription("Open an artifact in the browser"))

export const cli = Command.make("artifacts").pipe(
  Command.withDescription("Publish HTML and Markdown artifacts and share them"),
  Command.withSubcommands([login, publish, list, open]),
)

/** `Tag (status): detail` for API errors, `Tag: detail` for local ones. */
export const describeError = (error: unknown): string => {
  if (typeof error !== "object" || error === null || !("_tag" in error)) return String(error)
  const tag = String(error._tag)
  if (tag === "HttpClientError" && "reason" in error) {
    const reason = error.reason as { _tag: string; request: { url: string }; response?: { status: number } }
    return reason.response === undefined
      ? `${reason._tag}: ${reason.request.url}`
      : `${reason._tag} (${reason.response.status}): ${reason.request.url}`
  }
  const status = Schema.isSchema(error.constructor)
    ? Schema.resolveAnnotations(error.constructor as Schema.Top)?.["httpApiStatus"]
    : undefined
  const { _tag, ...fields } = error as Record<string, unknown>
  const detail = "message" in error && error.message !== "" ? String(error.message) : JSON.stringify(fields)
  return `${tag}${typeof status === "number" ? ` (${status})` : ""}: ${detail}`
}

export const VERSION = "0.1.0"

/** Runs one invocation. Parse errors are already printed by effect/cli; everything else is printed here. */
export const runCli = (args: ReadonlyArray<string>) =>
  Command.runWith(cli, { version: VERSION })(args).pipe(
    Effect.tapError((error) =>
      CliError.isCliError(error) ? Effect.void : Console.error(`error: ${describeError(error)}`),
    ),
  )
