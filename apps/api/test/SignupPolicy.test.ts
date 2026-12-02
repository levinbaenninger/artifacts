import { describe, expect, it } from "vite-plus/test"
import * as SignupPolicy from "../src/SignupPolicy.ts"

describe("SignupPolicy", () => {
  it("is open for *", () => {
    const policy = SignupPolicy.parse(" * ")
    expect(SignupPolicy.allows(policy, "anyone@example.com")).toBe(true)
    expect(SignupPolicy.isOpen(policy)).toBe(true)
  })

  it("is closed when unset", () => {
    for (const raw of ["", " ", ",, ,"]) {
      const policy = SignupPolicy.parse(raw)
      expect(SignupPolicy.allows(policy, "anyone@example.com")).toBe(false)
      expect(SignupPolicy.isOpen(policy)).toBe(false)
    }
  })

  it("admits only listed emails, ignoring case and spaces", () => {
    const policy = SignupPolicy.parse("Ada@Example.com, bob@example.com")
    expect(SignupPolicy.allows(policy, "ada@example.com")).toBe(true)
    expect(SignupPolicy.allows(policy, " BOB@example.com")).toBe(true)
    expect(SignupPolicy.allows(policy, "eve@example.com")).toBe(false)
    expect(SignupPolicy.allows(policy, "ada@example.com.evil.example")).toBe(false)
    expect(SignupPolicy.isOpen(policy)).toBe(true)
  })

  it("does not treat * inside a list as a wildcard", () => {
    expect(SignupPolicy.allows(SignupPolicy.parse("*,ada@example.com"), "eve@example.com")).toBe(false)
  })
})
