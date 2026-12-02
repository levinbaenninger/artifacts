import { Layer } from "effect"
import { ApiClient } from "./api/ApiClient.ts"
import { Auth } from "./api/Auth.ts"

/** The domain services every page builds on. Needs the platform `HttpClient` from the entry module. */
export const Services = Layer.mergeAll(ApiClient.layer, Auth.layer)
