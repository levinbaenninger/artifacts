#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer, Stdio } from "effect"
import { FetchHttpClient } from "effect/http"
import { runCli } from "./Cli.ts"

Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  return yield* runCli(yield* stdio.args)
}).pipe(
  Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)),
  NodeRuntime.runMain({ disableErrorReporting: true }),
)
