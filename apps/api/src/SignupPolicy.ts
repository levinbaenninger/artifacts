/** Who may create an account, parsed from `SIGNUP_ALLOWED_EMAILS`. An empty allow-list is closed. */
export type SignupPolicy =
  | { readonly _tag: "Open" }
  | { readonly _tag: "AllowList"; readonly emails: ReadonlySet<string> }

const normalize = (email: string) => email.trim().toLowerCase()

export const parse = (raw: string): SignupPolicy =>
  raw.trim() === "*"
    ? { _tag: "Open" }
    : {
        _tag: "AllowList",
        emails: new Set(
          raw
            .split(",")
            .map(normalize)
            .filter((e) => e !== ""),
        ),
      }

export const allows = (policy: SignupPolicy, email: string): boolean =>
  policy._tag === "Open" || policy.emails.has(normalize(email))

/** Whether anyone at all can sign up; the SPA shows the sign-up form only then. */
export const isOpen = (policy: SignupPolicy): boolean => policy._tag === "Open" || policy.emails.size > 0
