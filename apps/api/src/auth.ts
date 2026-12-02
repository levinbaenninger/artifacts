import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2"
import { betterAuth } from "better-auth"
import { APIError } from "better-auth/api"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"
import { authPlugins } from "./authPlugins.ts"
import { authTables, relations } from "./db/schema.ts"
import * as SignupPolicy from "./SignupPolicy.ts"

const make = (e: Cloudflare.Env) => {
  const signup = SignupPolicy.parse(e.SIGNUP_ALLOWED_EMAILS)
  const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret } = e
  return betterAuth({
    secret: e.BETTER_AUTH_SECRET,
    // No static URL: api is reachable only through the web front-door, which forwards the original request, so the
    // request host is the web origin. allowedHosts pins which hosts count. protocol must be explicit, or the
    // __Secure- cookie prefix follows NODE_ENV. [S2, S5]
    baseURL: { allowedHosts: e.AUTH_ALLOWED_HOSTS.split(","), protocol: e.AUTH_PROTOCOL },
    database: drizzleAdapter(drizzle(e.DB, { relations }), { provider: "sqlite", schema: authTables }),
    emailAndPassword: { enabled: e.AUTH_MODE === "password" },
    socialProviders: e.AUTH_MODE === "github" && clientId && clientSecret ? { github: { clientId, clientSecret } } : {},
    databaseHooks: {
      user: {
        create: {
          // Runs for email sign-up and for a first GitHub sign-in alike.
          before: async (user) => {
            if (!SignupPolicy.allows(signup, user.email)) {
              throw new APIError("FORBIDDEN", { code: "SIGNUP_CLOSED", message: "Sign-up is closed for this email" })
            }
          },
        },
      },
    },
    plugins: authPlugins,
  })
}

export type Auth = ReturnType<typeof make>
let cached: Auth | undefined
/** Built on first use inside a request, once per isolate. Every direct `auth.api.*` call must pass `headers`. [S2] */
export const getAuth = (env: Cloudflare.Env): Auth => (cached ??= make(env))

export interface User {
  readonly id: string
  readonly email: string
  readonly name: string
  readonly via: "session" | "apiKey"
}

/**
 * Who sent `headers`, or why nobody: `Bearer art_…` is an API key; anything else (cookie, session bearer, nothing)
 * goes to getSession with the headers. [S5]
 */
export const userOf = async (env: Cloudflare.Env, headers: Headers): Promise<User | string> => {
  const auth = getAuth(env)
  const token = /^Bearer (.+)$/i.exec(headers.get("authorization") ?? "")?.[1] ?? ""
  if (!token.startsWith("art_")) {
    const session = await auth.api.getSession({ headers })
    if (!session) return "no session"
    const { id, email, name } = session.user
    return { id, email, name, via: "session" }
  }
  const result = await auth.api.verifyApiKey({ body: { key: token }, headers })
  if (!result.valid || !result.key) return `invalid api key: ${result.error?.code ?? "unknown"}`
  const { user } = authTables
  const owner = await drizzle(env.DB)
    .select({ id: user.id, email: user.email, name: user.name })
    .from(user)
    .where(eq(user.id, result.key.referenceId))
    .get()
  return owner ? { ...owner, via: "apiKey" } : "invalid api key: no user"
}
