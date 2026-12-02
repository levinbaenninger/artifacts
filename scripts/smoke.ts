// End-to-end assertions against a running stage (docs/plan.md §10 U1).
// usage: node scripts/smoke.ts [web url, default http://localhost:8787]
// The expired-URL check signs with the stage's content key: CONTENT_SIGNING_KEY, else the local alchemy state of
// stage ALCHEMY_STAGE (default dev_$USER). Against a remote stage without CONTENT_SIGNING_KEY it is skipped.
// SMOKE_RUN fixes the run id, so a deploy can allow-list the two sign-up emails smoke-<run>-{owner,other}@example.com.
// SIGNUP_INVITE_CODE, when set, goes with each sign-up as x-invite-code: a deployed preview needs it.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Schema } from "effect"
import * as ContentUrl from "../packages/domain/src/ContentUrl.ts"

const base = new URL(process.argv[2] ?? "http://localhost:8787").origin
const run = process.env.SMOKE_RUN ?? `${Date.now()}`
// Random and never printed: on a deployed stage the run id is in public CI logs.
const password = crypto.randomUUID()
const local = ["localhost", "127.0.0.1"].includes(new URL(base).hostname)
// A malformed header value makes Headers throw an error that quotes it, so check it first and never print it.
// Trimmed like the api trims it, so every code the api accepts passes here too.
const inviteCode = process.env.SIGNUP_INVITE_CODE?.trim() || undefined
if (inviteCode !== undefined && !/^[\x20-\x7e]{1,256}$/.test(inviteCode)) {
  console.error("SIGNUP_INVITE_CODE must be 1 to 256 printable ASCII characters, without line breaks")
  process.exit(2)
}

const results: Array<boolean> = []
const check = async (name: string, body: () => Promise<void>) => {
  try {
    await body()
    results.push(true)
    console.log(`PASS  ${name}`)
  } catch (error) {
    results.push(false)
    console.log(
      `FAIL  ${name}\n      ${error instanceof Error ? error.message.split("\n").join("\n      ") : String(error)}`,
    )
  }
}

type Auth = { readonly cookie: string } | { readonly token: string } | undefined

const request = (
  method: string,
  path: string,
  options: { auth?: Auth; body?: unknown; origin?: string; headers?: Record<string, string> } = {},
) => {
  const headers = new Headers({ ...options.headers, origin: options.origin ?? base })
  if (options.auth && "cookie" in options.auth) headers.set("cookie", options.auth.cookie)
  if (options.auth && "token" in options.auth) headers.set("authorization", `Bearer ${options.auth.token}`)
  if (options.body !== undefined) headers.set("content-type", "application/json")
  return fetch(new URL(path, base), {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
}

/** An auth body can hold a session or a key, and CI logs are public: of those, a failure names only the error code. */
const printable = (response: Response, text: string) => {
  if (!new URL(response.url).pathname.startsWith("/api/auth/")) return text.slice(0, 300)
  const code = (() => {
    try {
      return JSON.parse(text).code
    } catch {
      return undefined
    }
  })()
  return typeof code === "string" && /^[A-Z_]+$/.test(code) ? `code ${code}` : "auth body withheld"
}

const json = async (response: Response, status: number) => {
  const text = await response.text()
  if (response.status !== status) {
    assert.fail(`expected ${status}, got ${response.status}: ${printable(response, text)}`)
  }
  if (text === "") return undefined
  try {
    return JSON.parse(text)
  } catch {
    return assert.fail(`${response.status} is not JSON: ${printable(response, text)}`)
  }
}

const sessionCookie = (response: Response) => {
  const cookies = response.headers.getSetCookie().map((c) => c.split(";")[0]!)
  const cookie = cookies.find((c) => /^(__Secure-)?better-auth\.session_token=/.test(c))
  if (!cookie) assert.fail(`no session_token cookie among ${cookies.length} Set-Cookie headers`)
  return { cookie }
}

const signUp = async (who: string) => {
  const email = `smoke-${run}-${who}@example.com`
  const response = await request("POST", "/api/auth/sign-up/email", {
    body: { email, password, name: who },
    headers: inviteCode === undefined ? {} : { "x-invite-code": inviteCode },
  })
  await json(response, 200)
  return { email, auth: sessionCookie(response) }
}

const signingKey = () => {
  if (process.env.CONTENT_SIGNING_KEY) return process.env.CONTENT_SIGNING_KEY
  const stage = process.env.ALCHEMY_STAGE ?? `dev_${process.env.USER}`
  const file = new URL(`../.alchemy/state/artifacts/${stage}/ContentSigningKey.json`, import.meta.url)
  return JSON.parse(readFileSync(file, "utf8")).attr.text.__redacted__ as string
}

const SANDBOX = "sandbox allow-scripts allow-popups allow-forms allow-modals"
const assertContentHeaders = (response: Response) => {
  assert.equal(response.headers.get("content-security-policy"), SANDBOX)
  assert.equal(response.headers.get("x-content-type-options"), "nosniff")
  assert.equal(response.headers.get("referrer-policy"), "no-referrer")
  assert.equal(response.headers.get("x-robots-tag"), "noindex")
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/)
  assert.equal(response.headers.get("cache-control"), "private, no-store")
  assert.equal(response.headers.get("set-cookie"), null)
}

const htmlV1 = `<!doctype html><h1>smoke ${run} v1</h1>`
const htmlV2 = `<!doctype html><h1>smoke ${run} v2</h1><script>document.title = "é ✓"</script>`
const markdown = `# Smoke ${run}\n\nSome *emphasis* and a list:\n\n- one\n- two\n`

let owner: { email: string; auth: { cookie: string } } | undefined
let apiKey = ""
let html: any
let md: any
let v2: any

await check("sign up", async () => {
  owner = await signUp("owner")
})

await check("sign in", async () => {
  const response = await request("POST", "/api/auth/sign-in/email", { body: { email: owner!.email, password } })
  await json(response, 200)
  owner!.auth = sessionCookie(response)
})

await check('GET /api/me by cookie is via "session"', async () => {
  const me = await json(await request("GET", "/api/me", { auth: owner!.auth }), 200)
  assert.equal(me.via, "session")
  assert.equal(me.email, owner!.email)
})

await check("GET /api/me without credentials is 401", async () => {
  const body = await json(await request("GET", "/api/me"), 401)
  assert.equal(body._tag, "Unauthorized")
})

await check("create an API key", async () => {
  const created = await json(
    await request("POST", "/api/auth/api-key/create", { auth: owner!.auth, body: { name: "smoke" } }),
    200,
  )
  if (typeof created?.key !== "string" || !created.key.startsWith("art_")) assert.fail("no art_ key in the response")
  apiKey = created.key
})

await check('GET /api/me by API key is via "apiKey"', async () => {
  const me = await json(await request("GET", "/api/me", { auth: { token: apiKey } }), 200)
  assert.equal(me.via, "apiKey")
  assert.equal(me.email, owner!.email)
})

await check("15 calls with one key all succeed", async () => {
  const statuses = []
  for (let i = 0; i < 15; i++) statuses.push((await request("GET", "/api/me", { auth: { token: apiKey } })).status)
  assert.deepEqual(statuses, Array(15).fill(200))
})

const key = () => ({ token: apiKey })

await check("publish HTML", async () => {
  html = await json(
    await request("POST", "/api/artifacts", {
      auth: key(),
      body: { title: "Smoke HTML", kind: "html", content: htmlV1, source: "smoke" },
    }),
    201,
  )
  assert.match(html.artifact.id, /^[a-z0-9]{16}$/)
  assert.equal(html.artifact.latestVersion, 1)
  assert.equal(html.artifact.visibility, "private")
  assert.equal(html.content.version, 1)
  assert.deepEqual(
    html.versions.map((v: any) => [v.version, v.source]),
    [[1, "smoke"]],
  )
})

await check("publish Markdown", async () => {
  md = await json(
    await request("POST", "/api/artifacts", {
      auth: key(),
      body: { title: "Smoke Markdown", kind: "markdown", content: markdown },
    }),
    201,
  )
  assert.equal(md.artifact.kind, "markdown")
  assert.equal(md.artifact.latestVersion, 1)
})

await check("a second publish is version 2", async () => {
  v2 = await json(
    await request("POST", `/api/artifacts/${html.artifact.id}/versions`, {
      auth: key(),
      body: { content: htmlV2, title: "Smoke HTML v2" },
    }),
    201,
  )
  assert.equal(v2.artifact.latestVersion, 2)
  assert.equal(v2.artifact.title, "Smoke HTML v2")
  assert.equal(v2.content.version, 2)
  assert.deepEqual(
    v2.versions.map((v: any) => v.version),
    [2, 1],
  )
})

await check("5 concurrent publishes give 5 distinct contiguous versions", async () => {
  const views = await Promise.all(
    [1, 2, 3, 4, 5].map(async (i) =>
      json(
        await request("POST", `/api/artifacts/${html.artifact.id}/versions`, {
          auth: key(),
          body: { content: `<p>concurrent ${run} ${i}</p>` },
        }),
        201,
      ),
    ),
  )
  const versions = views.map((v) => v.content.version).sort((a, b) => a - b)
  assert.deepEqual(versions, [3, 4, 5, 6, 7])
  const view = await json(await request("GET", `/api/artifacts/${html.artifact.id}`, { auth: key() }), 200)
  assert.equal(view.artifact.latestVersion, 7)
  assert.deepEqual(
    view.versions.map((v: any) => v.version),
    [7, 6, 5, 4, 3, 2, 1],
  )
})

await check("content URL returns 200 with the exact HTML body and the §6 headers, no Set-Cookie", async () => {
  const view = await json(await request("GET", `/api/artifacts/${html.artifact.id}?version=2`, { auth: key() }), 200)
  assert.equal(view.content.version, 2)
  const response = await fetch(view.content.url)
  assert.equal(response.status, 200)
  assertContentHeaders(response)
  assert.equal(await response.text(), htmlV2)
})

await check("Markdown content URL returns rendered HTML with the §6 headers, no Set-Cookie", async () => {
  const response = await fetch(md.content.url)
  assert.equal(response.status, 200)
  assertContentHeaders(response)
  const body = await response.text()
  assert.match(body, new RegExp(`<h1>Smoke ${run}</h1>`))
  assert.match(body, /<em>emphasis<\/em>/)
  assert.match(body, /<li>one<\/li>/)
  assert.doesNotMatch(body, /^# Smoke/m)
})

await check("tampered content URL is 403", async () => {
  const url = new URL(v2.content.url)
  const sha = url.searchParams.get("h")!
  url.searchParams.set("h", (sha[0] === "a" ? "b" : "a") + sha.slice(1))
  assert.equal((await fetch(url)).status, 403)
})

if (!local && !process.env.CONTENT_SIGNING_KEY) console.log("SKIP  expired content URL is 403 (no CONTENT_SIGNING_KEY)")
else
  await check("expired content URL is 403", async () => {
    const url = new URL(v2.content.url)
    const claims = Schema.decodeUnknownSync(ContentUrl.Claims)({
      artifactId: html.artifact.id,
      version: 2,
      kind: "html",
      sha256: url.searchParams.get("h"),
      exp: Math.floor(Date.now() / 1000) - 1,
    })
    // The same claims with a future expiry must pass, so the 403 below is the expiry and not a wrong key.
    const live = await fetch(new URL(await ContentUrl.sign(signingKey(), { ...claims, exp: claims.exp + 60 }), url))
    assert.equal(live.status, 200, "control URL signed with the stage key")
    const expired = await fetch(new URL(await ContentUrl.sign(signingKey(), claims), url))
    assert.equal(expired.status, 403)
  })

await check("unsigned content URL is 400", async () => {
  const url = new URL(v2.content.url)
  url.searchParams.delete("s")
  assert.equal((await fetch(url)).status, 400)
})

await check("a second user gets 404 on get, publishVersion, update, remove and share.get (private)", async () => {
  const other = (await signUp("other")).auth
  const id = html.artifact.id
  const responses = [
    await request("GET", `/api/artifacts/${id}`, { auth: other }),
    await request("POST", `/api/artifacts/${id}/versions`, { auth: other, body: { content: "<p>mine now</p>" } }),
    await request("PATCH", `/api/artifacts/${id}`, { auth: other, body: { visibility: "link" } }),
    await request("DELETE", `/api/artifacts/${id}`, { auth: other }),
    await request("GET", `/api/share/${id}`, { auth: other }),
    await request("GET", `/api/share/${id}`),
  ]
  for (const response of responses) {
    const body = await json(response, 404)
    assert.deepEqual(body, { _tag: "ArtifactNotFound", id })
  }
  const view = await json(await request("GET", `/api/artifacts/${id}`, { auth: key() }), 200)
  assert.equal(view.artifact.latestVersion, 7, "the other user's publish must not land")
  assert.equal(view.artifact.visibility, "private")
})

await check('after visibility "link" an anonymous share.get is 200 and carries no ownerId', async () => {
  const updated = await json(
    await request("PATCH", `/api/artifacts/${html.artifact.id}`, { auth: key(), body: { visibility: "link" } }),
    200,
  )
  assert.equal(updated.artifact.visibility, "link")
  const share = await json(await request("GET", `/api/share/${html.artifact.id}`), 200)
  assert.equal(share.id, html.artifact.id)
  assert.equal(share.latestVersion, 7)
  assert.equal("ownerId" in share, false)
  assert.equal("versions" in share, false)
  assert.equal((await fetch(share.content.url)).status, 200)
})

await check("6 MiB content is 413", async () => {
  // 3 Mi two-byte characters: 6 MiB of UTF-8, but only 3 Mi UTF-16 units, so it passes the schema's length cap
  // and reaches the handler's byte cap. Plain ASCII of that size is a 400 from the schema (next check).
  const body = await json(
    await request("POST", "/api/artifacts", {
      auth: key(),
      body: { title: "too big", kind: "html", content: "é".repeat(3 * 1024 * 1024) },
    }),
    413,
  )
  assert.deepEqual(body, { _tag: "ContentTooLarge", maxBytes: 5 * 1024 * 1024, actualBytes: 6 * 1024 * 1024 })
})

await check("6 MiB of ASCII is 400 (schema length cap)", async () => {
  const response = await request("POST", "/api/artifacts", {
    auth: key(),
    body: { title: "too long", kind: "html", content: "a".repeat(6 * 1024 * 1024) },
  })
  await json(response, 400)
})

let listed: any

await check("a new artifact is first in GET /api/artifacts", async () => {
  listed = (
    await json(
      await request("POST", "/api/artifacts", {
        auth: key(),
        body: { title: "Smoke list", kind: "markdown", content: markdown },
      }),
      201,
    )
  ).artifact
  const list = await json(await request("GET", "/api/artifacts", { auth: key() }), 200)
  assert.equal(list[0].id, listed.id)
  assert.equal(list[0].title, "Smoke list")
})

await check("a rename and a visibility change show in GET /api/artifacts", async () => {
  await json(
    await request("PATCH", `/api/artifacts/${listed.id}`, {
      auth: key(),
      body: { title: "Smoke list, renamed", visibility: "link" },
    }),
    200,
  )
  const list = await json(await request("GET", "/api/artifacts", { auth: owner!.auth }), 200)
  const row = list.find((a: any) => a.id === listed.id)
  assert.ok(row, "renamed artifact missing from the list")
  assert.equal(row.title, "Smoke list, renamed")
  assert.equal(row.visibility, "link")
})

await check("a second user's GET /api/artifacts does not hold it", async () => {
  const email = `smoke-${run}-other@example.com`
  const response = await request("POST", "/api/auth/sign-in/email", { body: { email, password } })
  await json(response, 200)
  const list = await json(await request("GET", "/api/artifacts", { auth: sessionCookie(response) }), 200)
  assert.equal(
    list.some((a: any) => a.id === listed.id || a.id === html.artifact.id),
    false,
  )
})

await check("remove is 204 and the old content URL is 404", async () => {
  const before = await fetch(v2.content.url)
  assert.equal(before.status, 200)
  await json(await request("DELETE", `/api/artifacts/${html.artifact.id}`, { auth: key() }), 204)
  assert.equal((await fetch(v2.content.url)).status, 404)
  await json(await request("GET", `/api/artifacts/${html.artifact.id}`, { auth: key() }), 404)
})

await check("a removed artifact is gone from GET /api/artifacts", async () => {
  const list = await json(await request("GET", "/api/artifacts", { auth: key() }), 200)
  assert.equal(
    list.some((a: any) => a.id === html.artifact.id),
    false,
  )
  assert.ok(list.some((a: any) => a.id === listed.id))
})

await check("Origin https://evil.example on sign-in is 403", async () => {
  const response = await request("POST", "/api/auth/sign-in/email", {
    body: { email: owner!.email, password },
    origin: "https://evil.example",
  })
  await json(response, 403)
})

const failed = results.filter((ok) => !ok).length
console.log(`\n${results.length - failed} passed, ${failed} failed (${base}, run ${run})`)
process.exitCode = failed === 0 ? 0 : 1
