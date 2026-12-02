import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2"
import { betterAuth } from "better-auth"
import { APIError } from "better-auth/api"
import { env } from "cloudflare:workers"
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
export const getAuth = (): Auth => (cached ??= make(env))
