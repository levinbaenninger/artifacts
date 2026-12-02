import { defineConfig } from "drizzle-kit"

// Both files: drizzle-kit only sees top-level table exports, and schema.ts re-exports the auth tables inside an object.
export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/db/schema.ts", "./src/db/auth-schema.ts"],
  out: "./migrations",
})
