import { Option } from "effect"
import { describe, expect, it } from "vite-plus/test"
import { AppRoute } from "../src/routes.ts"

describe("sign-in route", () => {
  it("an old invite link still opens sign-in, and the code never reaches the page", () => {
    const route = Option.getOrThrow(AppRoute.parse("/sign-in?invite=s3cret&next=%2Fa%2Fabc"))
    expect(route._tag).toBe("SignIn")
    expect(route.search).toEqual({ next: "/a/abc" })
  })
})
