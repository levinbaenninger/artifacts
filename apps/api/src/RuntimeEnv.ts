import { WorkerEnvironment } from "@alchemy.run/cloudflare/Workers/WorkerRuntime"
import { Context, Effect, Layer, Option } from "effect"

/**
 * The api Worker's bindings. A class Worker's init also runs in Node while the stack is planned, where there is no
 * env and the workerd-only env module cannot load. So env is a function, called only while serving.
 */
export class RuntimeEnv extends Context.Service<RuntimeEnv, () => Cloudflare.Env>()("artifacts/RuntimeEnv") {
  static readonly layer = Layer.effect(
    RuntimeEnv,
    Effect.map(Effect.serviceOption(WorkerEnvironment), (env) => () => {
      if (Option.isNone(env)) throw new Error("no Worker environment: not running in workerd")
      return env.value as Cloudflare.Env
    }),
  )
}
