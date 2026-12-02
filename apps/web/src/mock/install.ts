// Dev-only (`vp dev --mode mock`): answers same-origin `/api/*` in the browser, so every page works without the api.
// `?mock-auth=github|password|closed` switches the sign-in config, `?mock-ttl=<seconds>` shortens signed links,
// `?mock-reset` reseeds the data.
import { makeApiHandler } from "./api.ts"
import { handleAuth } from "./auth.ts"
import { load, save } from "./store.ts"

const params = new URLSearchParams(location.search)
if (params.has("mock-reset")) localStorage.clear()
const state = load()
const mode = params.get("mock-auth")
if (mode === "github" || mode === "password") state.authMethod = mode
if (mode !== null) state.signUpOpen = mode !== "closed"
const ttl = Number(params.get("mock-ttl"))
if (params.has("mock-ttl") && Number.isInteger(ttl) && ttl > 0) state.ttlSeconds = ttl
save(state)

const api = makeApiHandler(state)
const realFetch = globalThis.fetch.bind(globalThis)
const latency = () => new Promise((resolve) => setTimeout(resolve, 150 + Math.random() * 200))

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init)
  await latency()
  return url.pathname.startsWith("/api/auth/")
    ? handleAuth(request, url.pathname.slice("/api/auth/".length), state)
    : api(request)
}
console.info("[mock] api mocked in the browser; ?mock-auth=github|password|closed, ?mock-ttl=<s>, ?mock-reset")
