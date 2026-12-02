// Only for `pnpm dlx auth@1.7.29 generate --config src/auth.cli.ts --output src/db/auth-schema.ts -y`; never bundled.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2"
import { betterAuth } from "better-auth"
import { authPlugins } from "./authPlugins.ts"

export const auth = betterAuth({
  secret: "auth-cli-only-secret-auth-cli-only-secret",
  baseURL: "http://localhost:8787",
  database: drizzleAdapter({} as never, { provider: "sqlite" }),
  emailAndPassword: { enabled: true },
  socialProviders: { github: { clientId: "cli", clientSecret: "cli" } },
  plugins: authPlugins,
})
