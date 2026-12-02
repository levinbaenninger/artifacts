import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Stack } from "alchemy/Stack"
import { Config, Effect, Option, Schema } from "effect"

// `alchemy.run.ts` and `ApiWorker.ts` both declare these; a resource is declared once per id.
export const Db = Cloudflare.D1.Database("Db", { migrations: "./apps/api/migrations" })
export const Bucket = Effect.flatMap(Stack, ({ stage }) =>
  Cloudflare.R2.Bucket("Bucket", { forceDestroy: stage !== "prod" }),
)
export const AuthSecret = Alchemy.Random("AuthSecret")
export const SigningKey = Alchemy.Random("ContentSigningKey")

/** The untrusted-content origin. */
export const Content = Effect.gen(function* () {
  const bucket = yield* Bucket
  const signingKey = yield* SigningKey
  return yield* Cloudflare.Worker("Content", {
    main: "./apps/content/src/worker.ts",
    dev: { port: 8789, strictPort: true },
    env: { BUCKET: bucket, CONTENT_SIGNING_KEY: signingKey.text },
  })
})

/** Deterministic, so api can trust the web host before web exists. [S2] */
export const webName = (stage: string) => `artifacts-${stage.replaceAll("_", "-")}-web`

/**
 * The account's workers.dev subdomain. Alchemy has no read-only lookup for it, so a deploy passes it in. Pinning it
 * keeps another account's Worker of the same name from counting as our web origin.
 */
const WorkersSubdomain = Config.schema(
  Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  "CLOUDFLARE_WORKERS_SUBDOMAIN",
)

/** A deployed stage's web host, the one host Better Auth accepts as its own origin there. [S2] */
export const deployedWebHost = (stage: string) =>
  WorkersSubdomain.pipe(Config.map((subdomain) => `${webName(stage)}.${subdomain}.workers.dev`))

/** The api Worker's props but `main`. `env` holds exactly the keys `env.d.ts` declares. */
export const apiProps = Effect.gen(function* () {
  const { stage } = yield* Stack
  // workerd evaluates props again at init, without AlchemyContext; the env it serves is the one planned here.
  const dev = Option.exists(yield* Effect.serviceOption(Alchemy.AlchemyContext), (c) => c.dev)
  const prod = stage === "prod"
  const content = yield* Content
  return {
    workersDev: false,
    dev: { port: 8788, strictPort: true },
    compatibility: { flags: ["nodejs_compat"] },
    env: {
      DB: yield* Db,
      BUCKET: yield* Bucket,
      BETTER_AUTH_SECRET: (yield* AuthSecret).text,
      CONTENT_SIGNING_KEY: (yield* SigningKey).text,
      CONTENT_URL: content.url.as<string>(),
      AUTH_PROTOCOL: dev ? "http" : "https", // [S5]
      AUTH_ALLOWED_HOSTS: dev ? "localhost:*,127.0.0.1:*" : deployedWebHost(stage),
      AUTH_MODE: prod ? "github" : "password", // [S4]
      SIGNUP_ALLOWED_EMAILS: Config.String("SIGNUP_ALLOWED_EMAILS").pipe(Config.withDefault(dev ? "*" : "")),
      // A deployed password stage cannot prove who owns an email, so sign-up there also needs the invite code.
      ...(!dev && !prod
        ? { SIGNUP_INVITE_CODE: Config.schema(Schema.Redacted(Schema.NonEmptyString), "SIGNUP_INVITE_CODE") }
        : {}),
      ...(prod
        ? {
            GITHUB_CLIENT_ID: Config.Redacted("GH_OAUTH_CLIENT_ID"),
            GITHUB_CLIENT_SECRET: Config.Redacted("GH_OAUTH_CLIENT_SECRET"),
          }
        : {}),
    },
  }
})
