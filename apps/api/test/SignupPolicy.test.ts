import { betterAuth } from "better-auth"
import { memoryAdapter } from "better-auth/adapters/memory"
import { describe, expect, it } from "vite-plus/test"
import * as SignupPolicy from "../src/SignupPolicy.ts"

const admits = (policy: SignupPolicy.SignupPolicy, email: string) =>
  SignupPolicy.judge(policy, email, null) === "Admitted"

describe("SignupPolicy emails", () => {
  it("is open for *", () => {
    const policy = SignupPolicy.parse(" * ")
    expect(admits(policy, "anyone@example.com")).toBe(true)
    expect(SignupPolicy.isOpen(policy)).toBe(true)
  })

  it("is closed when unset", () => {
    for (const raw of ["", " ", ",, ,"]) {
      const policy = SignupPolicy.parse(raw)
      expect(SignupPolicy.judge(policy, "anyone@example.com", null)).toBe("SIGNUP_CLOSED")
      expect(SignupPolicy.isOpen(policy)).toBe(false)
    }
  })

  it("admits only listed emails, ignoring case and spaces", () => {
    const policy = SignupPolicy.parse("Ada@Example.com, bob@example.com")
    expect(admits(policy, "ada@example.com")).toBe(true)
    expect(admits(policy, " BOB@example.com")).toBe(true)
    expect(admits(policy, "eve@example.com")).toBe(false)
    expect(admits(policy, "ada@example.com.evil.example")).toBe(false)
    expect(SignupPolicy.isOpen(policy)).toBe(true)
  })

  it("does not treat * inside a list as a wildcard", () => {
    expect(admits(SignupPolicy.parse("*,ada@example.com"), "eve@example.com")).toBe(false)
  })
})

describe("SignupPolicy invite", () => {
  it("is not needed where no code is configured", () => {
    expect(SignupPolicy.judge(SignupPolicy.parse("*"), "ada@example.com", "anything")).toBe("Admitted")
  })

  it("admits nobody when the configured code is blank", () => {
    for (const code of ["", "  "]) {
      const policy = SignupPolicy.parse("ada@example.com", code)
      expect(SignupPolicy.judge(policy, "ada@example.com", "")).toBe("INVITE_REQUIRED")
      expect(SignupPolicy.judge(policy, "ada@example.com", null)).toBe("INVITE_REQUIRED")
      expect(SignupPolicy.isOpen(policy)).toBe(false)
    }
  })

  it("checks the invite before the email, and needs both", () => {
    const policy = SignupPolicy.parse("ada@example.com", "s3cret")
    expect(SignupPolicy.judge(policy, "eve@example.com", "wrong")).toBe("INVITE_REQUIRED")
    expect(SignupPolicy.judge(policy, "ada@example.com", "s3cre")).toBe("INVITE_REQUIRED")
    expect(SignupPolicy.judge(policy, "ada@example.com", "s3cret!")).toBe("INVITE_REQUIRED")
    expect(SignupPolicy.judge(policy, "eve@example.com", "s3cret")).toBe("SIGNUP_CLOSED")
    expect(SignupPolicy.judge(policy, "ada@example.com", " s3cret ")).toBe("Admitted")
    expect(SignupPolicy.isOpen(policy)).toBe(true)
  })
})

describe("sign-up on a deployed preview stage", () => {
  const origin = "http://localhost:3000"
  // What auth.ts builds for a pr stage, on Better Auth's in-memory adapter instead of D1.
  const auth = betterAuth({
    secret: "a-test-secret-that-is-at-least-32-chars",
    baseURL: origin,
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    databaseHooks: SignupPolicy.databaseHooks(SignupPolicy.parse("ada@example.com", "s3cret")),
  })
  const signUp = async (email: string, inviteCode?: string) => {
    const headers = new Headers({ origin, "content-type": "application/json" })
    if (inviteCode !== undefined) headers.set(SignupPolicy.INVITE_HEADER, inviteCode)
    const response = await auth.handler(
      new Request(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers,
        body: JSON.stringify({ email, password: "correct horse battery", name: "Ada" }),
      }),
    )
    const body = (await response.json()) as { code?: string; user?: { email: string } }
    return { status: response.status, code: body.code, email: body.user?.email }
  }

  it("refuses without an invite, with a wrong one, and for an unlisted email; admits a listed email with it", async () => {
    expect(await signUp("ada@example.com")).toMatchObject({ status: 403, code: "INVITE_REQUIRED" })
    expect(await signUp("ada@example.com", "wrong")).toMatchObject({ status: 403, code: "INVITE_REQUIRED" })
    expect(await signUp("eve@example.com", "s3cret")).toMatchObject({ status: 403, code: "SIGNUP_CLOSED" })
    expect(await signUp("ada@example.com", "s3cret")).toEqual({
      status: 200,
      code: undefined,
      email: "ada@example.com",
    })
  })
})
