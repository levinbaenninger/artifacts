import * as Cloudflare from "@alchemy.run/cloudflare"
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare"
import * as GitHub from "@alchemy.run/github"
import * as Alchemy from "alchemy"
import * as Output from "alchemy/Output"
import { Stack } from "alchemy/Stack"
import { Config, Effect, Layer } from "effect"
import ApiWorker from "./apps/api/src/ApiWorker.ts"
import { Content, webName } from "./apps/api/src/Resources.ts"

// `alchemy dev` keeps state in .alchemy/ and needs no Cloudflare account; deploy, plan and destroy use the account. [S1]
const state = Layer.unwrap(
  Effect.map(Alchemy.AlchemyContext, (c) => (c.dev ? Alchemy.localState() : Cloudflare.state())),
)

export default Alchemy.Stack(
  "artifacts",
  { providers: Layer.mergeAll(Cloudflare.providers(), GitHub.providers(), DomainCloudflare.providers()), state },
  Effect.gen(function* () {
    const { stage } = yield* Stack
    const content = yield* Content
    const api = yield* ApiWorker
    const web = yield* Cloudflare.Website.Vite("Web", {
      name: webName(stage),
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
