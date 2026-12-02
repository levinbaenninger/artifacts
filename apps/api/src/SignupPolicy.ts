import { APIError } from "better-auth/api"

/** Which emails may create an account, parsed from `SIGNUP_ALLOWED_EMAILS`. An empty allow-list is closed. */
export type Emails = { readonly _tag: "Open" } | { readonly _tag: "AllowList"; readonly emails: ReadonlySet<string> }

/**
 * Whether sign-up also needs the stage's invite code, sent as the `x-invite-code` header. A deployed preview needs
 * one, because nothing proves an email belongs to whoever types it. A blank code admits nobody.
 */
export type Invite = { readonly _tag: "NotRequired" } | { readonly _tag: "Required"; readonly code: string }

export interface SignupPolicy {
  readonly emails: Emails
  readonly invite: Invite
}

export const INVITE_HEADER = "x-invite-code"

const normalize = (email: string) => email.trim().toLowerCase()

const parseEmails = (raw: string): Emails =>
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

/** `inviteCode` is `SIGNUP_INVITE_CODE`: unset where no invite is needed, set (maybe blank) where one is. */
export const parse = (allowedEmails: string, inviteCode?: string): SignupPolicy => ({
  emails: parseEmails(allowedEmails),
  invite: inviteCode === undefined ? { _tag: "NotRequired" } : { _tag: "Required", code: inviteCode.trim() },
})

/** Compares every byte of the expected code whatever the input, so timing does not reveal a matching prefix. */
const sameCode = (expected: string, given: string) => {
  const a = new TextEncoder().encode(expected)
  const b = new TextEncoder().encode(given)
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ (b[i] ?? 0)
  return a.length > 0 && diff === 0
}

export type Verdict = "Admitted" | "INVITE_REQUIRED" | "SIGNUP_CLOSED"

/** The invite is judged first, so without it a refusal says nothing about the allow-list. */
export const judge = (policy: SignupPolicy, email: string, inviteCode: string | null): Verdict => {
  if (policy.invite._tag === "Required" && !sameCode(policy.invite.code, inviteCode?.trim() ?? "")) {
    return "INVITE_REQUIRED"
  }
  const { emails } = policy
  return emails._tag === "Open" || emails.emails.has(normalize(email)) ? "Admitted" : "SIGNUP_CLOSED"
}

/** Whether anyone at all can sign up; the SPA shows the sign-up form only then. */
export const isOpen = ({ emails, invite }: SignupPolicy): boolean =>
  (emails._tag === "Open" || emails.emails.size > 0) && !(invite._tag === "Required" && invite.code === "")

const messages: Record<Exclude<Verdict, "Admitted">, string> = {
  INVITE_REQUIRED: "Sign-up needs a valid invite code",
  SIGNUP_CLOSED: "Sign-up is closed for this email",
}

/**
 * Better Auth's `databaseHooks`, enforcing `policy` on every new user: email sign-up and a first GitHub sign-in alike.
 * The hook gets the endpoint context of the request that creates the user, or null outside one.
 */
export const databaseHooks = (policy: SignupPolicy) => ({
  user: {
    create: {
      before: async (
        user: { readonly email: string },
        context: { readonly headers?: Headers | undefined; readonly request?: Request | undefined } | null,
      ) => {
        const inviteCode = (context?.headers ?? context?.request?.headers)?.get(INVITE_HEADER) ?? null
        const verdict = judge(policy, user.email, inviteCode)
        // Returning false would surface as a generic 400 FAILED_TO_CREATE_USER.
        if (verdict !== "Admitted") throw new APIError("FORBIDDEN", { code: verdict, message: messages[verdict] })
      },
    },
  },
})
