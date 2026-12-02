import { type MockState, save } from "./store.ts"

const json = (body: unknown, status = 200) => Response.json(body, { status })
const unauthorized = () => json({ message: "Unauthorized", code: "UNAUTHORIZED" }, 401)

const user = (session: NonNullable<MockState["session"]>) => ({
  id: "mock-user",
  email: session.email,
  name: session.name,
  emailVerified: true,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
})

/** Better Auth's `/api/auth/*` routes, as far as the SPA uses them. */
export const handleAuth = async (request: Request, path: string, state: MockState): Promise<Response> => {
  const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, string>) : {}
  const signIn = (email: string, name: string) => {
    state.session = { email, name }
    save(state)
    return json({ redirect: false, token: "mock-session", user: user(state.session) })
  }
  switch (path) {
    case "sign-in/email":
      return body["password"] === "wrong"
        ? json({ message: "Invalid email or password", code: "INVALID_EMAIL_OR_PASSWORD" }, 401)
        : signIn(body["email"] ?? "", body["email"]?.split("@")[0] ?? "")
    case "sign-up/email":
      return state.signUpOpen
        ? signIn(body["email"] ?? "", body["name"] ?? "")
        : json({ message: "Sign-up is closed", code: "SIGN_UP_CLOSED" }, 403)
    case "sign-in/social":
      state.session = { email: "octocat@github.example", name: "octocat" }
      save(state)
      return json({ url: body["callbackURL"] ?? "/", redirect: true })
    case "sign-out":
      state.session = null
      save(state)
      return json({ success: true })
    case "get-session":
      return json(state.session === null ? null : { session: { id: "mock-session" }, user: user(state.session) })
    case "api-key/list":
      return state.session === null ? unauthorized() : json({ apiKeys: state.keys, total: state.keys.length })
    case "api-key/create": {
      if (state.session === null) return unauthorized()
      const key = `art_${Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("")}`
      const created = {
        id: crypto.randomUUID(),
        name: body["name"] ?? null,
        start: key.slice(0, 7),
        createdAt: new Date().toISOString(),
      }
      state.keys.unshift(created)
      save(state)
      return json({ ...created, key })
    }
    case "api-key/delete": {
      if (state.session === null) return unauthorized()
      const index = state.keys.findIndex((k) => k.id === body["keyId"])
      if (index === -1) return json({ message: "API key not found", code: "KEY_NOT_FOUND" }, 404)
      state.keys.splice(index, 1)
      save(state)
      return json({ success: true })
    }
    default:
      console.warn(`[mock] unhandled auth route: ${request.method} /api/auth/${path}`)
      return json({ message: `mock: no route for ${path}` }, 404)
  }
}
