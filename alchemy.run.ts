import * as Cloudflare from "@alchemy.run/cloudflare"
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import { Stack } from "alchemy/Stack"
import { Config, Effect, Layer } from "effect"

// `alchemy dev` keeps state in .alchemy/ and needs no Cloudflare account; deploy, plan and destroy use the account. [S1]
const state = Layer.unwrap(
  Effect.map(Alchemy.AlchemyContext, (c) => (c.dev ? Alchemy.localState() : Cloudflare.state())),
)

export default Alchemy.Stack(
  "artifacts",
  { providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers()), state },
  Effect.gen(function* () {
    const { stage } = yield* Stack
    const { dev } = yield* Alchemy.AlchemyContext
    const prod = stage === "prod"
    // Deterministic, so api can trust the web host before web exists. [S2]
    const webName = `artifacts-${stage.replaceAll("_", "-")}-web`
    const db = yield* Cloudflare.D1.Database("Db", { migrations: "./apps/api/migrations" })
    const bucket = yield* Cloudflare.R2.Bucket("Bucket", { forceDestroy: !prod })
    const authSecret = yield* Alchemy.Random("AuthSecret")
    const signingKey = yield* Alchemy.Random("ContentSigningKey")
    const content = yield* Cloudflare.Worker("Content", {
      main: "./apps/content/src/worker.ts",
      dev: { port: 8789, strictPort: true },
      env: { BUCKET: bucket, CONTENT_SIGNING_KEY: signingKey.text },
    })
    const api = yield* Cloudflare.Worker("Api", {
      main: "./apps/api/src/worker.ts",
      workersDev: false,
      dev: { port: 8788, strictPort: true },
      env: {
        DB: db,
        BUCKET: bucket,
        BETTER_AUTH_SECRET: authSecret.text,
        CONTENT_SIGNING_KEY: signingKey.text,
        CONTENT_URL: content.url.as<string>(),
        AUTH_PROTOCOL: dev ? "http" : "https", // [S5]
        AUTH_ALLOWED_HOSTS: dev ? "localhost:*,127.0.0.1:*" : `${webName}.*.workers.dev`,
        AUTH_MODE: prod ? "github" : "password", // [S4]
        SIGNUP_ALLOWED_EMAILS: Config.String("SIGNUP_ALLOWED_EMAILS").pipe(Config.withDefault(dev ? "*" : "")),
        ...(prod
          ? {
              GITHUB_CLIENT_ID: Config.Redacted("GH_OAUTH_CLIENT_ID"),
              GITHUB_CLIENT_SECRET: Config.Redacted("GH_OAUTH_CLIENT_SECRET"),
            }
          : {}),
      },
    })
    const web = yield* Cloudflare.Website.Vite("Web", {
      name: webName,
      rootDir: "./apps/web",
      main: "front-door.ts",
      dev: { port: 8787, strictPort: true },
      assets: { notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*"] },
      env: { API: api },
    })
    // Only a PR deploy exports PULL_REQUEST, so dev and prod never ask for a GitHub token. Same id: updated in place.
    const github = yield* GitHub.GitHubEnv
    if (github?.pr !== undefined) {
      // GITHUB_SHA is the PR's merge commit; HEAD_SHA is the commit the author pushed.
      const sha = yield* Config.String("HEAD_SHA").pipe(Config.withDefault(github.sha))
      yield* GitHub.Comment("PreviewComment", {
        owner: github.owner,
        repository: github.repository,
        issueNumber: github.pr,
        body: Output.interpolate`Preview of \`${sha.slice(0, 7)}\`: ${web.url}`,
      })
    }
    return { web: web.url, content: content.url, stage }
  }),
)
