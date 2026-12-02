import * as D from "@artifacts/domain"
import { NodeServices } from "@effect/platform-node"
import { ConfigProvider, Console, Effect, Exit, Layer, Path, Redacted, Stdio, Stream } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { spawnSync } from "node:child_process"
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test"
import { runCli } from "../src/Cli.ts"
import { settingsPath } from "../src/Settings.ts"

// The frozen contract served in-process, with an in-memory store and one valid key.
const GOOD_KEY = "art_good"
const user = { id: D.UserId.make("u1"), email: "owner@example.com", name: "Owner", via: "apiKey" as const }
type Fields = { -readonly [K in keyof D.Artifact]: D.Artifact[K] }
const store = new Map<D.ArtifactId, { fields: Fields; versions: Array<D.ArtifactVersion> }>()
const payloads: Array<unknown> = []

const viewOf = (id: D.ArtifactId) => {
  const entry = store.get(id)!
  return new D.ArtifactView({
    artifact: new D.Artifact(entry.fields),
    versions: [...entry.versions].reverse(),
    content: new D.ContentLink({ version: entry.fields.latestVersion, url: "http://content/x", expiresAt: 9 }),
  })
}
const addVersion = (id: D.ArtifactId, source: string | undefined) => {
  const entry = store.get(id)!
  const version = D.Version.make(entry.versions.length + 1)
  entry.versions.push(
    new D.ArtifactVersion({
      version,
      sha256: D.Sha256.make("a".repeat(64)),
      sizeBytes: 1,
      source: source ?? null,
      createdAt: 1,
    }),
  )
  entry.fields.latestVersion = version
  entry.fields.updatedAt = Date.UTC(2026, 11, 2)
}
const found = (id: D.ArtifactId) => (store.has(id) ? Effect.void : Effect.fail(new D.ArtifactNotFound({ id })))

const Auth = Layer.succeed(
  D.Authentication,
  D.Authentication.of({
    bearer: (httpEffect, { credential }) =>
      Redacted.value(credential) === GOOD_KEY
        ? Effect.provideService(httpEffect, D.CurrentUser, user)
        : Effect.fail(new D.Unauthorized({ message: "invalid api key: INVALID_API_KEY" })),
  }),
)
const Account = HttpApiBuilder.group(D.Api, "account", (h) =>
  h.handle("me", () => Effect.map(D.CurrentUser, (u) => new D.Me(u))),
)
const Artifacts = HttpApiBuilder.group(D.Api, "artifacts", (h) =>
  h.handleAll({
    list: () => Effect.succeed([...store.values()].map((e) => new D.Artifact(e.fields)).reverse()),
    create: ({ payload }) =>
      Effect.sync(() => {
        payloads.push(payload)
        const id = D.ArtifactId.make(`${store.size + 1}`.padStart(16, "a"))
        const fields: Fields = {
          id,
          ownerId: user.id,
          title: payload.title,
          kind: payload.kind,
          visibility: payload.visibility ?? "private",
          latestVersion: D.Version.make(1),
          createdAt: 1,
          updatedAt: 1,
        }
        store.set(id, { fields, versions: [] })
        addVersion(id, payload.source)
        return viewOf(id)
      }),
    get: ({ params }) => Effect.as(found(params.id), viewOf(params.id)),
    publishVersion: ({ params, payload }) =>
      Effect.andThen(
        found(params.id),
        Effect.sync(() => {
          payloads.push(payload)
          const entry = store.get(params.id)!
          if (payload.title !== undefined) entry.fields.title = payload.title
          addVersion(params.id, payload.source)
          return viewOf(params.id)
        }),
      ),
    update: ({ params, payload }) =>
      Effect.andThen(
        found(params.id),
        Effect.sync(() => {
          payloads.push(payload)
          const entry = store.get(params.id)!
          Object.assign(entry.fields, payload)
          return viewOf(params.id)
        }),
      ),
    remove: ({ params }) => found(params.id),
  }),
)
const Share = HttpApiBuilder.group(D.Api, "share", (h) =>
  h.handle("get", ({ params }) => Effect.fail(new D.ArtifactNotFound({ id: params.id }))),
)
const Meta = HttpApiBuilder.group(D.Api, "meta", (h) =>
  h.handle("config", () => Effect.succeed(new D.AppConfig({ authMethods: ["password"], signUpOpen: true }))),
)
const { handler, dispose } = HttpRouter.toWebHandler(
  HttpApiBuilder.layer(D.Api).pipe(
    Layer.provide([Account, Artifacts, Share, Meta]),
    Layer.provide(Auth),
    Layer.provide(HttpServer.layerServices),
  ),
)
afterAll(() => dispose())

const URL = "http://artifacts.test"
let home = ""
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "artifacts-cli-"))
  store.clear()
  payloads.length = 0
})

/** One CLI invocation against the in-process API. Config comes only from `env` plus a temp XDG_CONFIG_HOME. */
const run = async (
  args: ReadonlyArray<string>,
  options: {
    readonly stdin?: string
    readonly env?: Record<string, string>
    readonly onRequest?: (request: Request) => void
  } = {},
) => {
  const stdout: Array<string> = []
  const stderr: Array<string> = []
  const testConsole: Console.Console = {
    ...globalThis.console,
    log: (...parts) => void stdout.push(parts.join(" ")),
    error: (...parts) => void stderr.push(parts.join(" ")),
  }
  const exit = await Effect.runPromiseExit(
    runCli(args).pipe(
      Effect.provide(
        Layer.mergeAll(
          FetchHttpClient.layer,
          Stdio.layerTest({
            stdin: Stream.make(new TextEncoder().encode(options.stdin ?? "")),
            stdinIsTerminal: Effect.succeed(false),
          }),
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ XDG_CONFIG_HOME: home, ...options.env })),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
      Effect.provideService(FetchHttpClient.Fetch, (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init)
        options.onRequest?.(request)
        return handler(request)
      }),
      Effect.provideService(Console.Console, testConsole),
    ),
  )
  return { ok: Exit.isSuccess(exit), stdout: stdout.join("\n"), stderr: stderr.join("\n") }
}

const loggedIn = { ARTIFACTS_URL: URL, ARTIFACTS_TOKEN: GOOD_KEY }
const file = (name: string, content: string) => {
  const path = join(home, name)
  writeFileSync(path, content)
  return path
}
const configFile = () => join(home, "artifacts", "config.json")

describe("login", () => {
  it("verifies the piped key and stores it 0600", async () => {
    const result = await run(["login", "--url", `${URL}/`], { stdin: `${GOOD_KEY}\n` })
    expect(result).toMatchObject({ ok: true, stderr: "" })
    expect(result.stdout).toContain(`Logged in to ${URL} as owner@example.com`)
    expect(JSON.parse(readFileSync(configFile(), "utf8"))).toEqual({ url: URL, token: GOOD_KEY })
    expect(statSync(configFile()).mode & 0o777).toBe(0o600)
  })

  it("rejects a wrong key with Unauthorized (401) and stores nothing", async () => {
    const result = await run(["login", "--url", URL], { stdin: "art_wrong" })
    expect(result.ok).toBe(false)
    expect(result.stderr).toBe("error: Unauthorized (401): invalid api key: INVALID_API_KEY")
    expect(() => statSync(configFile())).toThrow()
  })

  it("replaces the file whole: a reader of the old file never sees it truncated", async () => {
    mkdirSync(join(home, "artifacts"), { mode: 0o700 })
    const old = `${JSON.stringify({ url: "http://old.test", token: "art_old" })}\n`
    writeFileSync(configFile(), old, { mode: 0o644 })
    // Still names the old file, as a reader that opened it before the login does.
    linkSync(configFile(), join(home, "reader"))
    const result = await run(["login", "--url", URL], { stdin: GOOD_KEY })
    expect(result.ok).toBe(true)
    expect(readFileSync(join(home, "reader"), "utf8")).toBe(old)
    expect(JSON.parse(readFileSync(configFile(), "utf8"))).toEqual({ url: URL, token: GOOD_KEY })
    expect(statSync(configFile()).mode & 0o777).toBe(0o600)
    expect(readdirSync(join(home, "artifacts"))).toEqual(["config.json"])
  })

  it("then publish and list use the stored key", async () => {
    await run(["login", "--url", URL], { stdin: GOOD_KEY })
    const result = await run(["publish", file("a.html", "<p>hi</p>"), "--json"])
    expect(result.ok).toBe(true)
    expect(JSON.parse(result.stdout)).toMatchObject({ version: 1, url: `${URL}/a/aaaaaaaaaaaaaaa1` })
  })
})

describe("publish", () => {
  it("creates an HTML artifact titled by its <title>", async () => {
    const result = await run(["publish", file("page.html", "<title>\n  My  Page </title><h1>x</h1>")], {
      env: loggedIn,
    })
    expect(result).toMatchObject({ ok: true, stderr: "" })
    expect(payloads).toEqual([{ title: "My Page", kind: "html", content: "<title>\n  My  Page </title><h1>x</h1>" }])
    expect(result.stdout).toBe(
      ["id       aaaaaaaaaaaaaaa1", "version  1", `url      ${URL}/a/aaaaaaaaaaaaaaa1`].join("\n"),
    )
  })

  it("defaults the kind from the extension and the title to the first heading, then the file name", async () => {
    await run(["publish", file("notes.md", "intro\n\n# Release notes\n")], { env: loggedIn })
    await run(["publish", file("plain.markdown", "no heading")], { env: loggedIn })
    await run(["publish", file("bare.html", "<p>no title</p>")], { env: loggedIn })
    await run(["publish", file("e.html", "<title>R&amp;D &#8212; Q&#x34;</title>")], { env: loggedIn })
    expect(payloads).toMatchObject([
      { title: "Release notes", kind: "markdown" },
      { title: "plain.markdown", kind: "markdown" },
      { title: "bare.html", kind: "html" },
      { title: "R&D \u2014 Q4", kind: "html" },
    ])
  })

  it("with --id publishes a new version, keeping the title unless the content or --title gives one", async () => {
    await run(["publish", file("page.html", "<title>First</title>")], { env: loggedIn })
    const id = "aaaaaaaaaaaaaaa1"
    const v2 = await run(["publish", file("notes.md", "no heading"), "--id", id, "--source", "codex", "--json"], {
      env: loggedIn,
    })
    expect(JSON.parse(v2.stdout)).toMatchObject({ id, version: 2, title: "First", kind: "html" })
    expect(v2.stderr).toBe(`warning: ${id} is html; the kind is fixed at creation, not markdown`)
    await run(["publish", file("notes.md", "# Second"), "--id", id], { env: loggedIn })
    await run(["publish", file("n.md", "# Ignored"), "--id", id, "--title", "Third"], { env: loggedIn })
    expect(payloads.slice(1)).toEqual([
      { content: "no heading", source: "codex" },
      { content: "# Second", title: "Second" },
      { content: "# Ignored", title: "Third" },
    ])
  })

  it("reads - from stdin and prints JSON with the share URL for link visibility", async () => {
    const result = await run(["publish", "-", "--kind", "markdown", "--visibility", "link", "--json"], {
      stdin: "# From stdin\n\nbody",
      env: loggedIn,
    })
    expect(payloads).toEqual([
      { title: "From stdin", kind: "markdown", content: "# From stdin\n\nbody", visibility: "link" },
    ])
    expect(JSON.parse(result.stdout)).toEqual({
      id: "aaaaaaaaaaaaaaa1",
      version: 1,
      title: "From stdin",
      kind: "markdown",
      visibility: "link",
      url: `${URL}/a/aaaaaaaaaaaaaaa1`,
      shareUrl: `${URL}/s/aaaaaaaaaaaaaaa1`,
    })
  })

  it("with --id and --visibility updates the visibility after publishing", async () => {
    await run(["publish", file("page.html", "<p>1</p>")], { env: loggedIn })
    const result = await run(
      ["publish", file("page.html", "<p>2</p>"), "--id", "aaaaaaaaaaaaaaa1", "--visibility", "link"],
      {
        env: loggedIn,
      },
    )
    expect(payloads.at(-1)).toEqual({ visibility: "link" })
    expect(result.stdout).toContain(`share    ${URL}/s/aaaaaaaaaaaaaaa1`)
  })

  it("names the API error and its status", async () => {
    const result = await run(["publish", file("page.html", "<p>x</p>"), "--id", "zzzzzzzzzzzzzzzz"], { env: loggedIn })
    expect(result).toMatchObject({ ok: false, stderr: 'error: ArtifactNotFound (404): {"id":"zzzzzzzzzzzzzzzz"}' })
  })

  it("ARTIFACTS_TOKEN overrides the stored key", async () => {
    await run(["login", "--url", URL], { stdin: GOOD_KEY })
    const result = await run(["publish", file("page.html", "<p>x</p>")], { env: { ARTIFACTS_TOKEN: "art_wrong" } })
    expect(result).toMatchObject({ ok: false, stderr: "error: Unauthorized (401): invalid api key: INVALID_API_KEY" })
  })

  it("never sends the stored key to another origin", async () => {
    await run(["login", "--url", URL], { stdin: GOOD_KEY })
    const elsewhere = "http://preview.test"
    const sent: Array<string> = []
    const result = await run(["publish", file("page.html", "<p>x</p>")], {
      env: { ARTIFACTS_URL: `${elsewhere}/` },
      onRequest: (request) => sent.push(request.url),
    })
    expect(result.ok).toBe(false)
    expect(result.stderr).toBe(
      `error: NotLoggedIn: the saved key is for ${URL}, not ${elsewhere}; ` +
        `run \`artifacts login --url ${elsewhere}\`, or set ARTIFACTS_TOKEN`,
    )
    expect(sent).toEqual([])
    const sameOrigin = await run(["list"], { env: { ARTIFACTS_URL: `${URL}/` } })
    expect(sameOrigin.ok).toBe(true)
  })

  it("asks for login when nothing is configured", async () => {
    const result = await run(["publish", file("page.html", "<p>x</p>")])
    expect(result.ok).toBe(false)
    expect(result.stderr).toMatch(/^error: NotLoggedIn: run `artifacts login/)
  })
})

describe("settings path", () => {
  const pathWith = (env: Record<string, string>) =>
    Effect.runSync(
      settingsPath.pipe(
        Effect.provide(Layer.mergeAll(Path.layer, ConfigProvider.layer(ConfigProvider.fromEnvRecord(env)))),
      ),
    )

  it("uses an absolute XDG_CONFIG_HOME, else ~/.config", () => {
    const fallback = join(homedir(), ".config", "artifacts", "config.json")
    expect(pathWith({ XDG_CONFIG_HOME: "/xdg" })).toBe("/xdg/artifacts/config.json")
    expect(pathWith({})).toBe(fallback)
    expect(pathWith({ XDG_CONFIG_HOME: "relative" })).toBe(fallback)
  })
})

describe("errors outside the API", () => {
  it("names a missing file and content the contract rejects", async () => {
    const missing = await run(["publish", join(home, "missing.html")], { env: loggedIn })
    expect(missing.ok).toBe(false)
    expect(missing.stderr).toMatch(/^error: PlatformError: NotFound: FileSystem\.readFile/)
    const empty = await run(["publish", file("empty.html", "")], { env: loggedIn })
    expect(empty.ok).toBe(false)
    expect(empty.stderr).toMatch(/^error: SchemaError: Expected a value with a length of at least 1/)
  })
})

describe("list", () => {
  it("prints a table, newest first, and JSON with URLs", async () => {
    await run(["publish", file("a.html", "<title>Alpha</title>")], { env: loggedIn })
    await run(["publish", file("b.md", "# Beta"), "--visibility", "link"], { env: loggedIn })
    const table = await run(["list"], { env: loggedIn })
    expect(table.stdout.split("\n")).toEqual([
      "ID                TITLE  KIND      VISIBILITY  VERSION  UPDATED",
      "aaaaaaaaaaaaaaa2  Beta   markdown  link        1        2026-12-02T00:00:00Z",
      "aaaaaaaaaaaaaaa1  Alpha  html      private     1        2026-12-02T00:00:00Z",
    ])
    const json = JSON.parse((await run(["list", "--json"], { env: loggedIn })).stdout)
    expect(json).toMatchObject([
      { id: "aaaaaaaaaaaaaaa2", title: "Beta", shareUrl: `${URL}/s/aaaaaaaaaaaaaaa2` },
      { id: "aaaaaaaaaaaaaaa1", title: "Alpha", url: `${URL}/a/aaaaaaaaaaaaaaa1`, shareUrl: null },
    ])
  })
})

describe("open", () => {
  it("--print prints the owner URL without needing a token", async () => {
    const result = await run(["open", "abcdefgh12345678", "--print"], { env: { ARTIFACTS_URL: URL } })
    expect(result).toMatchObject({ ok: true, stdout: `${URL}/a/abcdefgh12345678` })
  })

  it("rejects a malformed id at parse time", async () => {
    const result = await run(["open", "NOT-AN-ID", "--print"], { env: { ARTIFACTS_URL: URL } })
    expect(result.ok).toBe(false)
    expect(result.stderr).toContain("NOT-AN-ID")
  })
})

describe("the artifacts binary", () => {
  const bin = (args: ReadonlyArray<string>, env: Record<string, string>) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "../src/index.ts"), ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, XDG_CONFIG_HOME: home, ...env },
    })

  it("exits 0 for --help", () => {
    const result = bin(["--help"], {})
    expect(result.status).toBe(0)
    expect(result.stdout).toContain("publish")
  })

  it("exits 1 and names the error when the API is unreachable", () => {
    const result = bin(["list"], { ARTIFACTS_URL: "http://127.0.0.1:9", ARTIFACTS_TOKEN: "art_x" })
    expect(result.status).toBe(1)
    expect(result.stderr).toBe("error: TransportError: http://127.0.0.1:9/api/artifacts\n")
  })
})
