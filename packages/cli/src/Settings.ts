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

/** `ARTIFACTS_URL` wins over the file. */
export const loadUrl = Effect.gen(function* () {
  const env = yield* Config.String("ARTIFACTS_URL").pipe(Config.option)
  if (Option.isSome(env)) return Option.some(yield* normalizeUrl(env.value))
  return Option.map(yield* readFile, (file) => file.url)
})

/** A saved key is only ever sent to the origin it was saved for. */
export const loadSettings = Effect.gen(function* () {
  const url = yield* loadUrl
  const envToken = yield* Config.Redacted("ARTIFACTS_TOKEN").pipe(Config.option)
  if (Option.isSome(url) && Option.isSome(envToken)) return { url: url.value, token: envToken.value } satisfies Settings
  const file = yield* readFile
  if (Option.isNone(url) || Option.isNone(file)) {
    return yield* new NotLoggedIn({
      message: "run `artifacts login --url <url>`, or set ARTIFACTS_URL and ARTIFACTS_TOKEN",
    })
  }
  const origin = new URL(url.value).origin
  const savedOrigin = new URL(file.value.url).origin
  if (origin !== savedOrigin) {
    return yield* new NotLoggedIn({
      message: `the saved key is for ${savedOrigin}, not ${origin}; run \`artifacts login --url ${origin}\`, or set ARTIFACTS_TOKEN`,
    })
  }
  return { url: url.value, token: Redacted.make(file.value.token) } satisfies Settings
})

/**
 * Written to a fresh 0600 file in the 0700 directory, then renamed over the old one: a reader sees the old file or
 * the new one, never half of either, and the key is never in a looser file.
 */
export const saveSettings = Effect.fn("saveSettings")(function* (settings: Settings) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = yield* settingsPath
  yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 })
  const text = yield* Schema.encodeEffect(SettingsFile)({ url: settings.url, token: Redacted.value(settings.token) })
  const temp = `${file}.${crypto.randomUUID()}.tmp`
  yield* Effect.gen(function* () {
    yield* fs.writeFileString(temp, `${text}\n`, { flag: "wx", mode: 0o600 })
    yield* fs.chmod(temp, 0o600)
    yield* fs.rename(temp, file)
  }).pipe(Effect.onError(() => fs.remove(temp, { force: true }).pipe(Effect.ignore)))
  return file
})
