# piano: Phase 1 plan

Private, single-owner, self-hosted remote agent orchestrator. Nuxt 4 + Nuxt UI frontend, pi-durable backend, better-auth (passkey only), Effect v4 on the server, deployed on Coolify.

## Goal
- Sign in with a passkey (phone + laptop).
- One setup wizard (first run and re-setup): unlock with setup code → passkey → connect **Claude subscription** (primary) or API key → default model.
- Chats: sidebar with "New chat" + chat history; main panel = pi-durable conversation output, live streaming, full history.
- Docker image ready for Coolify (no actual deploy yet).

## Out of scope (Phase 1)
Agent tools (bash/read/write), projects/repos/worktrees, in-chat model switching, multi-user, Coolify project/DNS creation, volume backups.

## Decisions
| Topic | Decision |
|---|---|
| Users | Single owner. Auth = security + phone access, not multi-tenancy. |
| Auth | better-auth 1.7.29 + `@better-auth/passkey`, passkey only. No email/password/OTP (no email provider). 30-day sliding sessions. Rate limit on, IP from `cf-connecting-ip`. |
| Bootstrap / recovery | **Setup code = security gate for the first passkey only** (and recovery). Setup mode is on when no owner exists OR `SETUP_TOKEN` env is set. No owner + no env: boot generates a random 128-bit one-time code (memory only) and prints `piano setup code: XXXX-…` in container logs (Jupyter-style); new code each boot until an owner exists. Recovery: set `SETUP_TOKEN` in Coolify + restart (boot warns while set). Constant-time check, rate limit (5/15min/IP), lockout after 20 failures → 5-min single-use signed grant cookie → `addPasskey({ createSession: true })` with `registration.requireSession: false` + `resolveUser` gated on the grant. `hooks.before` on registration requires grant OR fresh session. Code never stored or put in errors. |
| Claude Code | Uses the Pro/Max **subscription**, never API billing (`ANTHROPIC_API_KEY` always stripped). Primary, no terminal needed (works from phone): in-app **Connect Claude**: server runs `claude auth login --claudeai` under a PTY (`script -qefc 'stty cols 500 rows 50; exec claude auth login --claudeai'`; `COLUMNS` does not size the pty, `stty` does) with a fresh staging `CLAUDE_CONFIG_DIR` → returns claude.ai URL → user approves, pastes the code shown → server feeds it; on exit 0 `claude auth status` must show `loggedIn` + `subscriptionType` (plan), then the staging dir atomically replaces `DATA_DIR/claude` (old kept on failure). No secret stored: the CLI owns and auto-refreshes the credentials; requests run with `CLAUDE_CONFIG_DIR=DATA_DIR/claude` (no token). One pending login, 10-min timeout, kill process group on cancel/timeout/shutdown, delete staging dir, never log output. Fallback (collapsed "Already have a token?"): paste a `claude setup-token` token (encrypted, `CLAUDE_CODE_OAUTH_TOKEN`, ~1-year expiry), with docs + install links. `node-pty` only if `script` fails (ask). pi-claude-code vendored at `d5b5e04` into `packages/pi-claude-code`. |
| API key | Secondary option (anthropic/openai/openrouter), pi-ai `CredentialStore` on the `model_access` row. |
| Default model | Chosen in the wizard; each chat copies it at creation. |
| Settings | No forms: summary (passkeys, model access + token age/expiry, default model), each linking to its wizard step (`/setup?step=…`), plus Sign out. |
| Server runtime | Nuxt 4 / Nitro, single Node process. Effect v4 for Config, Db, Crypto, ModelAccess, Agent, typed errors; one `ManagedRuntime` on `globalThis`, handlers call `run(effect)`. better-auth and UI stay plain. |
| Data | `node:sqlite`, WAL, `busy_timeout=5000`. `DATA_DIR/app.sqlite` (better-auth + ours), `DATA_DIR/durable.sqlite` (pi-durable). |
| Agent | One Harness + one pi-ai `Models`. One durable conversation per chat. `harness.resume()` on open. No tools. |
| Secrets at rest | AES-256-GCM (`node:crypto`), key `CREDENTIALS_KEY` (back it up off-server). |
| Streaming | SSE `GET /api/chats/:id/stream?since=`: `{entries, live}`, heartbeat 20s (Cloudflare idle timeout). Paged history via `entries?before=`. |
| Deploy overlap | `agent_lease` row (15s TTL, renewed 5s). Harness opens lazily after acquiring it; SIGTERM closes + releases. `/api/health` never touches the Harness. |
| Hosting | Coolify context `ovh`, server `ovh-app-1`, Dockerfile build (based on `~/code/spk/Dockerfile`), volume at `/app/data`, port 3000, healthcheck `127.0.0.1:3000/api/health`, memory limit ~1.5 GB, Cloudflare-proxied subdomain. Node = latest LTS. |

## Setup wizard (`/setup`)
One flow for first setup and re-setup. Every step shows **how to get what it asks for before the input**. Server decides step state via `GET /api/setup/state` (no secrets): `{ ownerExists, setupMode, unlocked, freshSession, passkeys, modelAccess: {kind, provider, tokenCreatedAt?} | null, defaultModel | null }`. Owner exists + no session + setup mode off → `/login`.

| # | Step | First setup | Re-setup (signed in, or recovery) | How-to shown first |
|---|---|---|---|---|
| 1 | Unlock (security gate) | Setup code → `POST /api/setup/grant` | Skipped when signed in; shown in recovery | "Open **Coolify → piano → Logs**, copy the `piano setup code:` line. Recovering? Use the `SETUP_TOKEN` you set in Coolify → Environment." |
| 2 | Passkey | "Create passkey" | List (rename/delete, last one locked) + "Add another"; if session not fresh, "Confirm with your passkey" first. Replace = add new, then delete old. | "Saved by your device (Face ID, Touch ID, Windows Hello, password manager). Add one per device, e.g. phone + laptop." |
| 3 | Connect model | Tabs: **Claude subscription** (default) / API key | Current connection + Keep / Reconnect | Claude: "Needs Pro or Max. Sign in on claude.ai and paste back the code. Works from your phone." API key: per-provider "Get a key" link |
| 4 | Default model | Picker from `models.getAvailable()` (+ thinking level if supported) | Current + Keep / Change | "New chats start with this model; existing chats keep theirs." |
| ✓ | Done | → `/` | → `?from=settings` or `/` | |

Claude tab states: `idle → starting → awaiting_code → verifying → connected | error` (`POST /api/model-access/claude/start|finish|cancel`). Plain errors: code expired, no Pro/Max plan, timed out. "Already have a token?" → [install Claude Code](https://code.claude.com/docs/en/setup), run `claude setup-token`, [docs](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token).

API key links: Anthropic https://platform.claude.com/settings/keys · OpenAI https://platform.openai.com/api-keys · OpenRouter https://openrouter.ai/settings/keys. Save = one tiny validation completion.

Routing: no owner → `/setup`; signed in, no `model_access` → `/setup?step=model`. `/login` = one "Sign in with passkey" button (autofill) + "Lost your passkeys? Recovery" link explaining `SETUP_TOKEN`.

## Style rules (from `~/code/spk`)
Copy spk `app/app.config.ts` as-is (strip `compact:` classes) + colour/font/pointer parts of `app/assets/css/main.css` (drop code-block, `pre[data-language]`, compact rules).
- **Colours:** primary amber, secondary blue, success green, info blue, warning yellow, error red, neutral zinc. `--ui-primary` amber-700 light / amber-400 dark.
- **Surfaces alternate instead of borders:** `--ui-bg-base` (sidebar, header, overlays, surfaces in panel) vs `--ui-bg-panel` (main panel, cards). Light: base neutral-50, panel mix neutral-100/200. Dark: one step lighter than Nuxt UI defaults (bg 800, muted/elevated 700, accented 600, base 900, panel ≈ 25% elevated over 900).
- **No borders/rings anywhere:** fields use `--ui-bg-field` (fallback panel) + `ring-0`; focus = `bg-elevated`, no ring. Cards/modals/slideovers/drawers/toasts `ring-0 divide-y-0` on base. Floating menus: base bg + `shadow-xl shadow-black/10 dark:shadow-black/50 ring-0`. Neutral soft/subtle buttons take field colour.
- **Extra overrides piano needs** (S0, grep Nuxt UI theme for border/ring/divide): `chatPrompt` (field bg, ring-0, focus elevated), `chatMessage`, `dashboardSidebar`/`dashboardPanel`/`dashboardNavbar` (`border-0`), no separators.
- **Keyboard focus:** keep a primary `:focus-visible` outline on buttons/links (not shown on touch/mouse), for accessibility.
- **Fonts:** Geist / Geist Mono via `@theme` (`@nuxt/fonts`, bundled with Nuxt UI). **Pointer cursor** rule from spk.

## Schema
```sql
-- better-auth: user, session, account, verification, passkey
model_access(user_id TEXT PK → user, kind TEXT CHECK(kind IN ('api_key','claude_code')),
  provider TEXT, model_id TEXT, thinking_level TEXT NULL, secret_enc BLOB NULL, updated_at INT)
chat(id TEXT PK, user_id TEXT → user, conversation_id TEXT, title TEXT, created_at INT, updated_at INT)
  INDEX(user_id, updated_at)
agent_lease(id INTEGER PK CHECK(id=1), holder TEXT, expires_at INT)
-- Phase 2: project, project_repo, chat.project_id NULL, chat.cwd NULL
```

## File layout
```
AGENTS.md  Dockerfile  .dockerignore  .env.example  nuxt.config.ts  vitest.config.ts  pnpm-workspace.yaml
packages/pi-claude-code/            vendored @ d5b5e04 (MIT) + tsc build
app/layouts/default.vue auth.vue
app/pages/login.vue setup.vue settings.vue index.vue chat/[id].vue
app/components/setup/StepUnlock.vue StepPasskey.vue StepConnect.vue ConnectClaude.vue ConnectApiKey.vue StepModel.vue HowTo.vue
app/app.config.ts  app/assets/css/main.css      (from spk)
app/middleware/auth.global.ts  app/composables/useChatStream.ts  app/utils/auth-client.ts
server/services/Config.ts Db.ts Crypto.ts ModelAccess.ts Agent.ts SetupGate.ts ClaudeLogin.ts
server/utils/runtime.ts auth.ts entries.ts
server/plugins/boot.ts
server/api/health.get.ts  auth/[...all].ts  setup/state.get.ts  setup/grant.post.ts
server/api/model-access/index.get|put|delete.ts  models.get.ts  claude/start|finish|cancel.post.ts
server/api/chats/index.get|post.ts  [id]/entries.get.ts messages.post.ts abort.post.ts stream.get.ts
tests/*.test.ts
```

## Slices
| # | Slice | Depends on | Skills | Verify (no E2E) |
|---|---|---|---|---|
| M | **HTML/JS mockups** for design validation (`mockups/`) | – | frontend-design, nuxt-ui, web-design-guidelines | User review |
| M2 | Mockup pass: `setup.html` becomes the 4-step wizard (first-setup + re-setup states, "Confirm with your passkey", Claude connect states, API key links); remove `onboarding.html`; `settings.html` = summary + links; `styles.css` follows **Style rules** | M | frontend-design, web-design-guidelines | User review |
| S0 | Scaffold Nuxt 4 + Nuxt UI, pnpm, effect, vitest, AGENTS.md, `/api/health`, spk `app.config.ts` + trimmed `main.css` + extra no-border overrides | M2 approved | nuxt-ui, effect-ts | typecheck, dev boots, curl health; visual check light/dark: no border or ring anywhere |
| S1 | Effect core: Config, Db, Crypto, runtime + `run()` | S0 | effect-ts | unit: crypto round-trip/tamper, config errors |
| S2 | Auth + wizard steps 1–2: SetupGate (setup mode, generated code at boot, `SETUP_TOKEN`, grant, rate limit/lockout), registration hooks (grant or fresh session), `GET /api/setup/state`, `/setup` shell + Unlock + Passkey, `/login`, middleware, settings summary + sign out | S1 | better-auth ×2, nuxt-ui | unit: setup-mode truth table (owner × env); code generated only without owner+env; grant fails without/wrong code/after lockout; single-use; registration refused with no grant + stale session. Manual: localhost first setup; re-setup stale session → confirm → add; phone via tunnel |
| S3 | Agent: lease, Harness, Models, ModelAccess | S1 (∥ S2) | effect-ts | unit w/ pi-ai faux provider: turn, resume, lease handover |
| S4 | Claude Code **spike in a Linux container (never macOS, Keychain)**: (a) `claude setup-token` under `script -qfc` + temp `CLAUDE_CONFIG_DIR`: prints URL, uses the code-display callback (not localhost), accepts code on stdin, token parseable (`COLUMNS`, ANSI); (b) real turn via pi-claude-code with `CLAUDE_CODE_OAUTH_TOKEN` on the subscription, `fetchModels` or static list; (c) if `script` fails ask for node-pty; if no code-display callback, paste becomes primary. Then vendor + `ClaudeLogin` service | S0 (∥); integrate needs S3 | effect-ts | spike notes; unit: token parser on recorded output (wrapping, ANSI), timeout/cancel kills process (fake child); one real connect + turn in container |
| S5 | Wizard steps 3–4: Claude tab (Connect + "Already have a token?"), API key tab with "Get a key" links, Keep/Reconnect/Change, validation completion, model picker; settings links to steps | S2, S3, S4 | nuxt-ui | unit: secret never in any response incl. `/api/setup/state`; keep vs replace. Manual: full wizard from phone via tunnel |
| S6 | Chats API + SSE | S2, S3 | effect-ts | unit: entry mapping; curl -N stream, reconnect `since`, 404 |
| S7 | Chat UI: sidebar, messages, live partial, Stop, reconnect, mobile | S6 API shape (∥) | nuxt-ui, frontend-design, web-design-guidelines | typecheck; manual desktop + phone |
| S8 | Dockerfile (pinned claude CLI, vendored pkg, mount guard, PID 1 node), `.env.example`, SIGTERM | S3, S4 | – | docker build/run: health, no-volume exit, lease release, real Claude turn |

Parallel: after S0 → (S1 → S2 ∥ S3), S4 spike, S7 against the API shape. Then S5, S6, then S8.

## Dependencies (approved)
nuxt 4.7, @nuxt/ui 4.13, better-auth + @better-auth/passkey 1.7.29, effect 4.2.0, @earendil-works/pi-durable + pi-ai + chord pinned 1.8.0, vendored pi-claude-code @ d5b5e04, pinned `@anthropic-ai/claude-code` CLI in the image; dev: typescript, vue-tsc, vitest. Only if spike fails: node-pty (ask again).

## Risks
1. pi-durable is experimental: pin versions, read shipped `.d.ts`.
2. pi-claude-code v0.1 replaces Claude Code's request path; CLI updates can break it. Pin CLI, autoupdater off.
3. setup-token: reported 401 bugs (2026) and possible scope limits on model discovery → static model list fallback; ~1-year expiry shown in settings.
4. Killed-without-SIGTERM deploy → ~15s lease wait.
5. `cf-connecting-ip` spoofable if origin isn't locked to Cloudflare IPs.
6. Token in process env → Phase 2 tools need a clean env and a sandbox (never mount the Docker socket).

## Execution (approved: chain all slices, then review)
- Order: **S0 → S1 → (S2 ∥ S3 ∥ S4-spike) → S4-integrate → (S5 ∥ S6) → S7 → S8 → reviewer**.
- S0 installs **all** approved dependencies at once, so later (parallel) slices never touch `package.json` / `pnpm-lock.yaml`.
- Parallel builders only run on disjoint files; each gets an explicit file allowlist. Shared files (`nuxt.config.ts`, `server/utils/runtime.ts`, `server/plugins/boot.ts`, `app/middleware/auth.global.ts`) are owned by one slice per round; others report needed changes instead of editing them.
- Builders never commit. The orchestrator commits each slice after its checks pass, one Conventional Commit per slice (`feat(auth): …`), sequentially after a parallel round.
- S4 spike: anything needing the owner's real Claude sign-in (approve URL, real token, real turn) is deferred to a manual step reported at the end; the build proceeds with the paste-token path + the in-app flow verified up to "URL printed + code prompt".
