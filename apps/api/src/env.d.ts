// The api Worker's bindings, as declared in alchemy.run.ts.
declare namespace Cloudflare {
  interface Env {
    readonly DB: D1Database
    readonly BUCKET: R2Bucket
    readonly BETTER_AUTH_SECRET: string
    readonly CONTENT_SIGNING_KEY: string
    readonly CONTENT_URL: string
    readonly AUTH_PROTOCOL: "http" | "https"
    /** Comma-separated host patterns Better Auth accepts as its own origin. */
    readonly AUTH_ALLOWED_HOSTS: string
    readonly AUTH_MODE: "password" | "github"
    /** `*` for open sign-up, else a comma-separated allow-list; empty means closed. */
    readonly SIGNUP_ALLOWED_EMAILS: string
    /** Set on deployed password stages, where sign-up also needs it as the `x-invite-code` header. */
    readonly SIGNUP_INVITE_CODE?: string
    readonly GITHUB_CLIENT_ID?: string
    readonly GITHUB_CLIENT_SECRET?: string
  }
}
