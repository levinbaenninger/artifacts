import { homedir } from "node:os"
import { Config, Data, Effect, FileSystem, Option, Path, Redacted, Schema } from "effect"

/** Where the API lives and the key that calls it. `url` is the web origin; the API is under `{url}/api`. */
export interface Settings {
  readonly url: string
  readonly token: Redacted.Redacted<string>
}

export class NotLoggedIn extends Data.TaggedError("NotLoggedIn")<{ readonly message: string }> {}
export class InvalidUrl extends Data.TaggedError("InvalidUrl")<{ readonly message: string }> {}

const SettingsFile = Schema.fromJsonString(Schema.Struct({ url: Schema.String, token: Schema.String }))

/** `$XDG_CONFIG_HOME/artifacts/config.json`, else `~/.config/artifacts/config.json`. A relative XDG path is ignored. */
export const settingsPath = Effect.gen(function* () {
  const path = yield* Path.Path
  const xdg = yield* Config.String("XDG_CONFIG_HOME").pipe(Config.withDefault(""))
  return path.join(path.isAbsolute(xdg) ? xdg : path.join(homedir(), ".config"), "artifacts", "config.json")
})

/** Trailing slashes dropped, so `${url}/a/${id}` is well formed. */
export const normalizeUrl = (input: string) =>
  Effect.try({
    try: () => new URL(input).href.replace(/\/+$/, ""),
    catch: () => new InvalidUrl({ message: `not a URL: ${input}` }),
  })

const readFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const file = yield* settingsPath
  if (!(yield* fs.exists(file))) return Option.none()
  const text = yield* fs.readFileString(file)
  return Option.some(yield* Schema.decodeEffect(SettingsFile)(text))
})

/** `ARTIFACTS_URL` and `ARTIFACTS_TOKEN` win over the file, field by field. */
export const loadUrl = Effect.gen(function* () {
  const env = yield* Config.String("ARTIFACTS_URL").pipe(Config.option)
  if (Option.isSome(env)) return Option.some(yield* normalizeUrl(env.value))
  return Option.map(yield* readFile, (file) => file.url)
})

export const loadSettings = Effect.gen(function* () {
  const url = yield* loadUrl
  const envToken = yield* Config.Redacted("ARTIFACTS_TOKEN").pipe(Config.option)
  const token = Option.isSome(envToken) ? envToken : Option.map(yield* readFile, (file) => Redacted.make(file.token))
  if (Option.isNone(url) || Option.isNone(token)) {
    return yield* new NotLoggedIn({
      message: "run `artifacts login --url <url>`, or set ARTIFACTS_URL and ARTIFACTS_TOKEN",
    })
  }
  return { url: url.value, token: token.value } satisfies Settings
})

/** Written 0600 in a 0700 directory; chmod after the write so an older, looser file is tightened too. */
export const saveSettings = Effect.fn("saveSettings")(function* (settings: Settings) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = yield* settingsPath
  yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 })
  const text = yield* Schema.encodeEffect(SettingsFile)({ url: settings.url, token: Redacted.value(settings.token) })
  yield* fs.writeFileString(file, `${text}\n`, { mode: 0o600 })
  yield* fs.chmod(file, 0o600)
  return file
})
