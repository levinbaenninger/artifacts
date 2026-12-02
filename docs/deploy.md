# Deploying

`.github/workflows/deploy.yml` deploys to Cloudflare with Alchemy:

| event                                          | job          | stage     | what runs                                                                      |
| ---------------------------------------------- | ------------ | --------- | ------------------------------------------------------------------------------ |
| push to `main`                                 | `prod`       | `prod`    | `alchemy deploy`                                                               |
| PR opened, reopened or pushed (same repo only) | `pr`         | `pr-<n>`  | `alchemy deploy`, a PR comment with the preview URL, `scripts/smoke.ts` on it  |
| PR closed (same repo only)                     | `destroy-pr` | `pr-<n>`  | `alchemy destroy` from the PR's base revision; it refuses the stage `prod`     |

Every job is skipped until the repository variable `DEPLOY_ENABLED` is `true`. Until then the workflow shows as
skipped and needs no secrets. PRs from forks never deploy, because they get no secrets.

The `prod` job runs in the GitHub environment `production`, which only `main` may deploy to. The PR jobs run in
`preview`. Each environment holds its own Cloudflare token, so a PR job never sees prod's token or the GitHub OAuth
secret.

`destroy-pr` checks out the PR's base revision, not its head. `alchemy destroy` imports `alchemy.run.ts` and
everything it imports, so destroying from the head would run the closed PR's code once more. If a PR added a resource
type that the base's stack does not know yet, destroy may fail on it. Then merge the stack change to `main` first and
rerun the job, or destroy the stage by hand from a revision you have reviewed, with the `preview` token only. Never
run `alchemy destroy` from an unreviewed branch with your own credentials: it executes that branch's code. Previews
run only for PRs into `main`, so the base revision is always `main`.

`ci.yml` needs none of this. Its `e2e` job runs the whole stack under `alchemy dev` with local state and runs the
smoke against it.

## One-time setup

Do these in order. Steps 1 to 3 need a Cloudflare account; step 6 turns deploys on.

**Isolate previews in their own Cloudflare account.** A PR job runs the PR's code with the preview token, and a
Cloudflare token's write access covers the whole account. If the preview token works on prod's account, anyone who
can push a branch to this repository can open a PR whose code changes or deletes prod. That holds for one token
shared by both environments and equally for two tokens on one account. A separate account for previews, with its
own token, state store and workers.dev subdomain, is the real isolation. Two tokens on one account still help, as
each can be revoked alone, but they do not keep PR code away from prod. With a separate preview account, do steps 1
to 3 once per account.

### 1. Find the account ID and the workers.dev subdomain

In the Cloudflare dashboard, open **Workers & Pages**. The account ID is on the right of the overview page. The
subdomain is under **Account details → Subdomain**, shown as `<subdomain>.workers.dev`. If the account has never used
Workers, the page asks you to pick a subdomain first.

The deployed hosts follow from it:

- prod: `https://artifacts-prod-web.<subdomain>.workers.dev`
- PR 12: `https://artifacts-pr-12-web.<subdomain>.workers.dev`

With a token from step 2 you can also read it from the API:

```sh
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain"
```

Better Auth accepts exactly the stage's web host as its origin, subdomain included: another Cloudflare account can
deploy a Worker with the same name, so `artifacts-prod-web.*.workers.dev` would trust it too. Every deploy therefore
needs `CLOUDFLARE_WORKERS_SUBDOMAIN`. The workflow reads it with the call above before `alchemy deploy`; Alchemy has
no read-only lookup for it. A deploy by hand sets it itself, or fails naming the variable:

```sh
CLOUDFLARE_WORKERS_SUBDOMAIN=<subdomain> pnpm exec alchemy deploy --stage <stage>
```

Renaming the subdomain moves every stage's web host. Redeploy each stage after a rename, or sign-in on it fails.

### 2. Create the CI API tokens

Create one token for `production` and one for `preview`, each on its own account (see above).

**My Profile → API Tokens → Create Token → Create Custom Token.** Under **Permissions**, add these **Account**
permissions. The dashboard calls write access "Edit".

| permission group   | access |
| ------------------ | ------ |
| Workers Scripts    | Edit   |
| Workers KV Storage | Edit   |
| Workers R2 Storage | Edit   |
| D1                 | Edit   |
| Queues             | Edit   |
| Cloudflare Pages   | Edit   |
| Account Settings   | Edit   |
| Secrets Store      | Edit   |
| Workers Tail       | Read   |

Under **Account Resources**, include only that token's account. Secrets Store is required: in CI, Alchemy reads the state
store's credentials from the account's Secrets Store.

`pnpm exec alchemy provider cloudflare token --account-id <account id>` creates the same token from the terminal; pick
the groups above when it asks.

### 3. Sign in locally and bootstrap the state store

Deploys keep their state in a Worker on your account, which CI will not create on its own. From a checkout:

```sh
vp install
pnpm exec alchemy profile edit          # connect Cloudflare and sign in
pnpm exec alchemy profile show          # check the account is the one from step 1
pnpm exec alchemy state bootstrap --backend cloudflare
```

### 4. Create the GitHub OAuth app (prod sign-in)

Prod signs in with GitHub only. On GitHub, **Settings → Developer settings → OAuth Apps → New OAuth App**:

- Homepage URL: `https://artifacts-prod-web.<subdomain>.workers.dev`
- Authorization callback URL: `https://artifacts-prod-web.<subdomain>.workers.dev/api/auth/callback/github`

Then **Generate a new client secret**. Keep the client ID and the secret for step 5.

### 5. Create the environments and add their secrets

Create `production`, which only `main` may deploy to, and `preview`. In a private repository, environments and their
secrets need GitHub Pro, Team or Enterprise; on GitHub Free a private repository has neither, and this split does not
exist.

The `main`-only branch policy is what keeps PR code out of `production`. A same-repo PR can edit `deploy.yml` to ask
for `environment: production`, and the policy refuses it, because a PR runs on `refs/pull/<n>/merge`, not `main`. Do
not skip it.

The policy only protects prod as long as `main` itself is protected: anyone who can push to `main` runs code with the
production secrets. Before you give anyone write access (which is what lets their branches get previews), add a ruleset
that blocks direct pushes and force pushes to `main` and requires a reviewed pull request:

```sh
gh api -X POST "repos/$(gh repo view --json nameWithOwner -q .nameWithOwner)/rulesets" --input - <<'JSON'
{ "name": "protect main", "target": "branch", "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [ { "type": "deletion" }, { "type": "non_fast_forward" },
    { "type": "pull_request", "parameters": { "required_approving_review_count": 1,
      "dismiss_stale_reviews_on_push": true, "require_code_owner_review": false,
      "require_last_push_approval": true, "required_review_thread_resolution": false } } ] }
JSON
```

```sh
repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)
gh api -X PUT "repos/$repo/environments/production" --input - <<'JSON'
{ "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true } }
JSON
gh api -X POST "repos/$repo/environments/production/deployment-branch-policies" -f name=main -f type=branch
gh api -X PUT "repos/$repo/environments/preview"
```

To also approve each prod deploy by hand, add required reviewers. This PUT replaces the environment's settings, so it
repeats the branch policy. In a private repository, required reviewers need GitHub Enterprise.

```sh
gh api -X PUT "repos/$repo/environments/production" --input - <<JSON
{
  "reviewers": [{ "type": "User", "id": $(gh api user -q .id) }],
  "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
}
JSON
```

Then set the secrets on each environment:

```sh
gh secret set CLOUDFLARE_API_TOKEN  --env production   # prod's token from step 2
gh secret set CLOUDFLARE_ACCOUNT_ID --env production   # prod's account from step 1
gh secret set GH_OAUTH_CLIENT_ID    --env production   # from step 4
gh secret set GH_OAUTH_CLIENT_SECRET --env production  # from step 4

gh secret set CLOUDFLARE_API_TOKEN  --env preview      # the preview token from step 2
gh secret set CLOUDFLARE_ACCOUNT_ID --env preview      # the preview account from step 1
openssl rand -hex 16 | gh secret set SIGNUP_INVITE_CODE --env preview   # keep a copy to hand to reviewers
```

A job also inherits repository-level secrets, so a prod token left at repository level reaches the PR jobs. Run
`gh secret list` and delete any repository-level copy of these, for example `gh secret delete CLOUDFLARE_API_TOKEN`.

`SIGNUP_INVITE_CODE` guards sign-up on PR previews. Previews sign in with email and password and never verify an
email, so the allow-list alone would let anyone who knows an allow-listed address register it first. With the code,
sign-up needs both. The `pr` job fails early when the secret is missing; a preview never deploys without it. The code
is a secret shared among trusted reviewers, not a per-person credential (see
[Signing up on a PR preview](#signing-up-on-a-pr-preview)).

`GITHUB_TOKEN` is the workflow's own token; it posts the preview comment. Nothing to add.

### 6. Add the repository variables

```sh
gh variable set SIGNUP_ALLOWED_EMAILS --body "you@example.com"
gh variable set DEPLOY_ENABLED --body true
```

`SIGNUP_ALLOWED_EMAILS` is a comma-separated list of emails that may create an account, on prod and on every PR
stage. For prod, use the primary email of your GitHub account. Unset or empty means nobody can sign up; `*` opens
sign-up to anyone, which is a bad idea for a host that serves arbitrary HTML.

Set `DEPLOY_ENABLED` last. The next push to `main` deploys prod; the next push to a PR deploys its preview.

## Signing up on a PR preview

A reviewer needs an email in `SIGNUP_ALLOWED_EMAILS` and the invite code. Open
`https://artifacts-pr-<n>-web.<subdomain>.workers.dev/sign-in`, switch to **Create account** and type the code into
the **Invite code** field. The page never reads the code from the URL, so hand it over in a private message, not as
a link: a link puts it in browser history and request logs. A wrong or missing code is refused with
`INVITE_REQUIRED` before the email is looked at.

The code is one secret shared by every trusted reviewer, and previews do not verify that an allow-listed email
belongs to whoever signs up with it. Anyone who holds the code can register any allow-listed email that has no
account on that preview yet, another reviewer's included. Give the code only to people you would trust with each
other's preview accounts. Prod is not affected: it signs in with GitHub only.

Over HTTP, send the code as the `x-invite-code` header on `POST /api/auth/sign-up/email`.

## The smoke on PR previews

Preview sign-up is closed except for the allow-list, so the `pr` job allow-lists two emails for the smoke:
`smoke-<run>-owner@example.com` and `smoke-<run>-other@example.com`, with `<run>` random per deploy and masked in the
logs. The smoke signs both up with a random password it never prints, so nobody can sign in to those accounts later. It
sends `SIGNUP_INVITE_CODE` as the invite header; GitHub masks the secret in the logs.

The smoke's expired-URL check needs the stage's content signing key, which lives only in the state store. CI does not
read it, so that check is skipped on previews. It runs in `ci.yml`'s `e2e` job against `alchemy dev`.

Prod gets no smoke, because it has no email and password sign-in.

## Things to know

- Closing a PR destroys its stage, including its D1 database and R2 bucket. The preview comment stays.
- `BETTER_AUTH_SECRET` and `CONTENT_SIGNING_KEY` are generated per stage and kept in the state store. Losing the store
  rotates them: sessions end and signed content URLs stop working. API keys keep working.
- To deploy or destroy a stage by hand: `pnpm exec alchemy deploy --stage <stage>` and
  `pnpm exec alchemy destroy --stage <stage>`. A deploy needs `CLOUDFLARE_WORKERS_SUBDOMAIN` (step 1), and any stage
  other than `prod` also needs `SIGNUP_INVITE_CODE`. Destroy needs neither.
