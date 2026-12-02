import { D1Client } from "@effect/sql-d1"
import * as D1Drizzle from "drizzle-orm/effect-d1"
import { Context, Effect, Layer } from "effect"
import { RuntimeEnv } from "../RuntimeEnv.ts"
import { relations } from "./schema.ts"

const make = D1Drizzle.makeWithDefaults({ relations })

/** `env.DB`, looked up per call: the layer also builds in Node while the stack is planned, where there is no env. */
const lazyD1 = (env: () => Cloudflare.Env): D1Database => ({
  prepare: (query) => env().DB.prepare(query),
  batch: (statements) => env().DB.batch(statements),
  exec: (query) => env().DB.exec(query),
  withSession: (constraint) => env().DB.withSession(constraint),
  dump: () => env().DB.dump(),
})

/** Drizzle over D1 for reads and single-statement writes. Publishes go through `Publisher`'s raw batch. */
export class Db extends Context.Service<Db, Effect.Success<typeof make>>()("artifacts/Db") {
  static readonly layer = Layer.effect(Db, make).pipe(
    Layer.provide(Layer.unwrap(Effect.map(RuntimeEnv, (env) => D1Client.layer({ db: lazyD1(env) })))),
  )
}
