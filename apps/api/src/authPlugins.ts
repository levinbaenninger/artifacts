import { apiKey } from "@better-auth/api-key"
import { bearer } from "better-auth/plugins/bearer"

/** Shared by the Worker and `auth.cli.ts`, so the generated schema matches what runs. */
export const authPlugins = [
  bearer(),
  // The plugin default is 10 requests per day per key, which breaks agents on day one. [S7]
  apiKey({ defaultPrefix: "art_", rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 120 } }),
]
