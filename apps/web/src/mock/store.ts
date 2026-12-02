import type { Kind, Visibility } from "@artifacts/domain"

/** Dev-only in-memory backend state, persisted so full reloads (and preview navigation) keep it. */
export interface StoredVersion {
  readonly version: number
  readonly content: string
  readonly source: string | null
  readonly createdAt: number
}
export interface StoredArtifact {
  readonly id: string
  title: string
  readonly kind: Kind
  visibility: Visibility
  readonly createdAt: number
  updatedAt: number
  readonly versions: Array<StoredVersion>
}
export interface StoredKey {
  readonly id: string
  readonly name: string | null
  readonly start: string
  readonly createdAt: string
}
export interface MockState {
  session: { readonly email: string; readonly name: string } | null
  authMethod: "password" | "github"
  /** Lifetime of a signed content link; the real api uses 600. */
  ttlSeconds?: number
  signUpOpen: boolean
  readonly artifacts: Array<StoredArtifact>
  readonly keys: Array<StoredKey>
}

const STORAGE_KEY = "artifacts-mock-state-v1"
const minute = 60_000

const page = (heading: string, body: string, accent: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>
body{font:15px/1.6 system-ui,sans-serif;margin:0;padding:32px;color:#18181a;background:#fff}
h1{margin:0 0 8px;color:${accent}}button{font:inherit;padding:6px 12px;border-radius:6px;border:1px solid #ccc;background:#fafafa}
</style></head><body><h1>${heading}</h1><p>${body}</p>
<p><button onclick="this.textContent='Clicked '+(++window.n||(window.n=1))+'x'">Interactive button</button></p>
<p id="origin"></p><script>document.getElementById("origin").textContent="origin: "+String(window.origin)+", cookie: '"+(()=>{try{return document.cookie}catch(e){return "blocked"}})()+"'"</script>
</body></html>`

const seed = (now: number): MockState => ({
  session: null,
  authMethod: "password",
  signUpOpen: true,
  keys: [
    { id: "key1", name: "laptop", start: "art_x7Q", createdAt: new Date(now - 3 * 24 * 60 * minute).toISOString() },
  ],
  artifacts: [
    {
      id: "k3v9q2m7x1c8b4n6",
      title: "Quarterly revenue dashboard",
      kind: "html",
      visibility: "private",
      createdAt: now - 2 * 24 * 60 * minute,
      updatedAt: now - 12 * minute,
      versions: [
        {
          version: 1,
          content: page("Revenue, version 1", "A first sketch.", "#9a3412"),
          source: "claude-code",
          createdAt: now - 2 * 24 * 60 * minute,
        },
        {
          version: 2,
          content: page("Revenue, version 2", "Now with regions.", "#1d4ed8"),
          source: "claude-code",
          createdAt: now - 5 * 60 * minute,
        },
        {
          version: 3,
          content: page("Revenue, version 3", "Final numbers for Q3.", "#15803d"),
          source: "codex",
          createdAt: now - 12 * minute,
        },
      ],
    },
    {
      id: "p0r4t8w2e6y1u5i9",
      title: "Release notes 2.4",
      kind: "markdown",
      visibility: "link",
      createdAt: now - 6 * 60 * minute,
      updatedAt: now - 6 * 60 * minute,
      versions: [
        {
          version: 1,
          content: "# Release notes 2.4\n\nThis release adds sharing.\n\n- Share links\n- Version history\n- API keys",
          source: null,
          createdAt: now - 6 * 60 * minute,
        },
      ],
    },
    {
      id: "z5x1c7v3b9n2m8a4",
      title: "Onboarding checklist",
      kind: "html",
      visibility: "private",
      createdAt: now - 40 * 24 * 60 * minute,
      updatedAt: now - 40 * 24 * 60 * minute,
      versions: [
        {
          version: 1,
          content: page("Onboarding", "Day one tasks.", "#7c3aed"),
          source: "claude-code",
          createdAt: now - 40 * 24 * 60 * minute,
        },
      ],
    },
  ],
})

export const load = (): MockState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw !== null) return JSON.parse(raw) as MockState
  } catch {
    // fall through to a fresh seed
  }
  return seed(Date.now())
}

export const save = (state: MockState): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // private mode: state lives for this page load only
  }
}
