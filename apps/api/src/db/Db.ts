import { D1Client } from "@effect/sql-d1"
import { env } from "cloudflare:workers"
import * as D1Drizzle from "drizzle-orm/effect-d1"
import { Context, Effect, Layer } from "effect"
import { relations } from "./schema.ts"

const make = D1Drizzle.makeWithDefaults({ relations })

/** Drizzle over D1 for reads and single-statement writes. Publishes go through `Publisher`'s raw batch. */
export class Db extends Context.Service<Db, Effect.Success<typeof make>>()("artifacts/Db") {
  static readonly layer = Layer.effect(Db, make).pipe(Layer.provide(D1Client.layer({ db: env.DB })))
}
