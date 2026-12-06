# piano: Phase 1 plan

Private, single-owner, self-hosted remote agent orchestrator. Nuxt 4 + Nuxt UI frontend, pi-durable backend, better-auth (passkey only), Effect v4 on the server, deployed on Coolify.

## Goal
- Sign in with a passkey (phone + laptop).
- One setup wizard (first run and re-setup): unlock with setup code → passkey → connect **Claude subscription** (primary) or API key → default model.
- Chats: sidebar with "New chat" + chat history; main panel = pi-durable conversation output, live streaming, full history.
- Docker image ready for Coolify (no actual deploy yet).

## Out of scope (Phase 1)
Agent tools (bash/read/write), projects/repos/worktrees, multi-user, Coolify project/DNS creation, volume backups. (In-chat model switching moved into Phase 1.1.)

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

## Phase 1.1 – UI polish

**Goal:** A cleaner chat UI. The model and thinking level are picked in the message input and can change between turns. Replies render as markdown, and streamed text fades in. Each chat in the sidebar shows idle/thinking/done, the same on every tab and device. Chats get a short AI title. "New chat" becomes an icon button. The header shows an icon and the live title.

**Out of scope:** Connection-down UX, renaming chats by hand (only the `title_auto` guard ships), syntax highlighting, a sidebar SSE stream, keyboard shortcuts, changing the global default model from the chat.

### Decisions
| Topic | Decision |
|---|---|
| Input hints | Delete the `UKbd` hint line in `chat/[id].vue`. `index.vue` has none. |
| Header | `UDashboardNavbar icon="i-lucide-message-square"`. Title = the live `useChats` entry (falls back to `ChatDetail.title`). **Remove the `#right` slot**: no model badge, no connection dot or text. `useChatStream` reconnect logic is unchanged. |
| New chat button | Icon-only ghost `UButton` (`i-lucide-square-pen`, square, `aria-label="New chat"`) inside `UTooltip text="New chat"`, to the right of the logo in `#header`. A collapsed sidebar shows only the button. No shortcut. |
| Model + thinking picker | `ChatModelPicker` in the `UChatPrompt` `#footer` slot, left of `UChatPromptSubmit`. A ghost `UButton` (size sm, `i-lucide-chevron-down` trailing) opens a `UDropdownMenu`. Group 1 lists the models from `GET /api/model-access/models` as `type: 'checkbox'` items with `checked` on the current one. Group 2 has one "Thinking" item with `children` = that model's `thinkingLevels`, also as checkboxes; it is hidden when the only level is `off`. The menu gets a separator between groups by default. Trigger label = short name + level, e.g. `Opus 5.5 · Medium`: strip `Default (…)`, `Claude `, ` (Claude Code)`, then capitalise the level. When switching model, keep the level if the new model supports it, otherwise use the access default if supported, otherwise the model's lowest level above `off` (or `off`). Model list is fetched once per session (`useState`) and reloaded on error. |
| Picker: home page | Starts at the default from `model_access`; the choice goes with `POST /api/chats { text, model }`. |
| Picker: existing chat | Starts at the chat's model. A change calls `PATCH /api/chats/:id` immediately (optimistic, rolls back with a toast on error) and applies **from the next request**. pi-durable: "a change applies from the next request". |
| Global default | **Not changed by the picker.** Settings and the wizard stay the only place to set the default. |
| Per-chat model | `chat.model_provider/model_id/thinking_level` are saved at creation and on every PATCH. Chats created before this change have NULL there: `Chats.get` reads the durable `conversation.agent()` once and stores the result in those columns. |
| Changing the model (server) | pi-durable `Conversation.configure({ model, thinkingLevel }, ctx)`: one commit to the `pi.agent` document; `null` clears a field. New `Agent.configure(conv, { model, thinkingLevel })`. `Chats.setModel` checks the model is in `Agent.listModels()` and that the level is in its `thinkingLevels` (BadRequest otherwise), then calls `configure`, then updates the columns. Allowed while a run is in progress (no tools, so it only affects later requests). |
| Markdown | `@nuxtjs/mdc` **0.23.4** (the version spk uses with Nuxt 4 / UI 4.13), added to `modules`. Nuxt UI then registers its prose components automatically, which style the output. `app/composables/useMarkdown.ts` follows spk: one shared `createParseProcessor({ remark: { plugins: { 'remark-mdc': false } }, highlight: false, toc: false })`, LRU cache (500) for finished text. Raw HTML is never rendered: a small remark plugin (from spk `walk`) turns `html` nodes into text (mdc's default `rehype-raw` would otherwise render them), and images become links. `MDCRenderer :body="tree" :data="{}"`. Until the first parse finishes, show the raw text in `whitespace-pre-wrap`, so nothing jumps. **No syntax highlighting** for now (no shiki, smaller bundle). |
| Code blocks | Nuxt UI `ProsePre` already has a copy button (`copy: true`), so it's free. `app.config.ts` `prose.pre` / `prose.code`: `border-0`, `bg-(--ui-bg-base)`, keep the focus outline (style rule: no borders). |
| Fade + markdown | **Streaming always renders markdown**, re-parsed at most every **120 ms** (trailing throttle; the last chunk is always parsed). A rehype plugin `streamFade(shown)` wraps hast text that starts at or past source offset `shown` (the text length at the previous render) in `<span class="sf-N">`, splitting a node that is partly new. N alternates between 0 and 1 per render, so the CSS animation restarts even when Vue reuses the element. Text already shown is a plain text node again on the next render and never re-animates. `.streaming .sf-0, .streaming .sf-1 { animation: sf-0/1 .35s ease-out }` (opacity only, so no reflow), off under `prefers-reduced-motion`. Live parses are not cached. *Why:* it shows the final formatting while text streams, so nothing jumps between plain text and markdown at the end. The cost is one parse per 120 ms and one span per render, never one node per character. |
| Live → saved switch | The live row (`id: 'live'`) is replaced by the saved message, so `ChatText` remounts. A module-level `lastLive` (text → tree) lets the saved message reuse the last live tree if the text matches. Its spans don't animate because `.streaming` is not set, so the first frame is already the parsed markdown. |
| Chat status | Stored on the server: `running` if `run_started_at > coalesce(run_ended_at,0)`, `done` if `run_ended_at > coalesce(seen_at,0)`, otherwise `idle`. Pure `chatStatus(row)` in `server/utils/entries.ts`. |
| Detecting a run's end | `Chats.send` sets `run_started_at`, then starts a background task (`Effect.forkDetach`, kept from running twice by an in-memory `Set` per chat): `agent.waitIdle(conv)` → set `run_ended_at`, then auto-title. After a restart, `Chats.list` restarts the task for chats still marked running. |
| Live sidebar | Poll `GET /api/chats` every 4 s while `document.visibilityState === 'visible'`, plus one refresh when the tab becomes visible again. No new SSE. |
| Seen | `POST /api/chats/:id/seen` → `seen_at = now`. Sent when a chat opens, when its run ends while the tab is visible, and when the tab becomes visible again on an open chat. |
| Sidebar status | Fixed-width slot before the title: running = `i-lucide-loader-circle animate-spin motion-reduce:animate-none text-muted`; done = `size-2 rounded-full bg-primary`; idle = empty. Screen-reader text "Thinking" / "New reply". |
| Auto-title | When a run ends with `title_auto = 1`, `Agent.title(...)` summarises the first user message and first reply (each cut to 2000 characters) with `models.completeSimple`, outside the durable conversation: `maxTokens: 200`, 30 s timeout. `cleanTitle` strips quotes, punctuation and a `Title:` prefix, collapses whitespace, and keeps ≤6 words / ≤60 characters; an empty result counts as a failure. Written with `UPDATE … SET title=?, title_auto=0 WHERE id=? AND title_auto=1`. On failure: one log line, the current title stays, and it retries after the next run. |
| Title model | Cheapest per provider: `claude-code → claude-haiku-4-5-20251001` (no effort levels, so no `reasoning`), `anthropic → claude-haiku-5-5`, `openai → gpt-5-nano`, `openrouter → anthropic/claude-haiku-4.5`. If `getModel` doesn't have it, use the chat's model. `reasoning` = the lowest of `getSupportedThinkingLevels(model)` (`off` if supported), omitted when the model doesn't reason. |
| Dependencies | `@nuxtjs/mdc@0.23.4` (approved). Nothing else. |

### Schema (append to `MIGRATIONS`; the duplicate-column catch makes them safe to re-run)
```sql
ALTER TABLE chat ADD COLUMN title_auto INTEGER NOT NULL DEFAULT 1
ALTER TABLE chat ADD COLUMN run_started_at INTEGER
ALTER TABLE chat ADD COLUMN run_ended_at INTEGER
ALTER TABLE chat ADD COLUMN seen_at INTEGER
ALTER TABLE chat ADD COLUMN model_provider TEXT
ALTER TABLE chat ADD COLUMN model_id TEXT
ALTER TABLE chat ADD COLUMN thinking_level TEXT
```

### API and shared types (`shared/types/chat.ts`)
- `ChatModel = { provider: string; modelId: string; thinkingLevel?: string }`
- `ModelOption = { provider; modelId; name; reasoning; thinkingLevels: string[] }` (the shape `GET /api/model-access/models` already returns).
- `ChatSummary` gains `status: 'idle' | 'running' | 'done'`.
- `ChatDetail.model: ChatModel | null` (now this chat's own model, not the global default).
- `POST /api/chats { text?, model?: ChatModel }`: the model is optional, validated, and defaults to `model_access`.
- New `PATCH /api/chats/:id { provider, modelId, thinkingLevel? }` → `ChatModel`. 400 for an unknown model or unsupported level, 404 for another user's chat.
- New `POST /api/chats/:id/seen` → `{ ok }` (404 for another user's chat).

### Slices
| # | Slice | Files (owned) | Depends on | Skills | Verify (no E2E) |
|---|---|---|---|---|---|
| P0 | **Setup (orchestrator, before the parallel round):** `pnpm add @nuxtjs/mdc@0.23.4`, add it to `nuxt.config.ts` `modules`, `prose.pre/code` overrides in `app/app.config.ts`, type changes in `shared/types/chat.ts` (types only) | `package.json`, `pnpm-lock.yaml`, `nuxt.config.ts`, `app/app.config.ts`, `shared/types/chat.ts` | – | nuxt-ui | `pnpm typecheck`, `pnpm build`, dev boots; a test page shows a `ProsePre` with no border |
| P1 | **Server:** migrations, `chatStatus`/`cleanTitle`, background task, `Agent.configure` + `Agent.title`, `Chats.setModel/seen`, model in `create`/`get`, `PATCH` + `seen` routes, `index.post` takes `model` | `server/services/Db.ts`, `Chats.ts`, `Agent.ts`, `server/utils/entries.ts`, `server/api/chats/index.post.ts`, `[id].patch.ts` (new), `[id]/seen.post.ts` (new), `tests/chats.test.ts`, `tests/entries.test.ts`, `tests/agent.test.ts` | P0 | effect-ts | typecheck + `pnpm test`. Unit tests: `migrate` twice; `chatStatus` table; `cleanTitle` cases; fake provider: send → running → idle → done → seen → idle; AI title applied once and never overwrites `title_auto=0`; failed title call keeps the fallback; `setModel` changes the model the *next* turn uses (fake provider sees the new id) and rejects unknown models/levels; `create` with and without `model`; NULL columns are backfilled from `conversation.agent()`; 404 for another user on PATCH/seen |
| P2 | **Markdown + fade:** `useMarkdown` (processor, cache, raw-HTML/image plugin, `streamFade`, `lastLive`), `ChatText` (`text`, `streaming`; throttled parse; raw text until parsed), keyframes + reduced-motion | `app/composables/useMarkdown.ts` (new), `app/components/chat/Text.vue`, `app/assets/css/main.css`, `tests/markdown.test.ts` (new) | P0 | nuxt-ui, frontend-design, web-design-guidelines | typecheck; unit: `streamFade(shown)` wraps only text past `shown` (splits a partly-new node, alternates the class); raw `<script>`/`<img onerror>` comes out as text; finished parses are served from the cache. Manual: long streamed reply with lists and code, nothing jumps mid-stream or at the end, already-shown text never re-animates, copy button works, reduced motion = no animation, light and dark mode |
| P3 | **Model picker:** `ChatModelPicker` (v-model `ChatModel`, menu items, short label, level fallback) + `useModels` | `app/components/chat/ModelPicker.vue` (new), `app/composables/useModels.ts` (new) | P0 (types) | nuxt-ui, frontend-design, web-design-guidelines | typecheck; keyboard: open, move through models, open the Thinking submenu, Esc; checked marks right; level hidden for non-reasoning models |
| P4 | **Wiring:** remove hints and the header `#right` slot, header icon + live title, picker in both prompts (home → `create(text, model)`, chat → PATCH with rollback), icon-only New chat button, sidebar `StatusDot` + 4 s visible-only polling, seen calls, `:streaming` on the live row | `app/layouts/default.vue`, `app/pages/chat/[id].vue`, `app/pages/index.vue`, `app/composables/useChats.ts`, `app/components/chat/StatusDot.vue` (new) | P1, P2, P3 | nuxt-ui, frontend-design, web-design-guidelines | typecheck + `pnpm test`. Manual, two tabs: thinking shows in B within ~4 s; done shows; opening the chat in A clears it in B; the AI title appears in sidebar and header; pick Sonnet · Low in a chat → next reply uses it (check `conversation.agent()` or the server log), reload keeps it; home picker starts a chat on the chosen model; the global default is unchanged; no borders anywhere; mobile footer fits |

**Order:** P0 → (P1 ∥ P2 ∥ P3) → P4 → reviewer. Only P0 touches `package.json`, the lockfile, `nuxt.config.ts`, `app.config.ts` and `shared/types/chat.ts`. Parallel builders get an explicit file allowlist (above) and report anything they need changed outside it instead of editing it.

### Risks
1. The background task lives only in memory. A restart during a run leaves the chat marked running until `Chats.list` restarts the task. If the harness can't open (lease), each poll retries it and logs an error.
2. On a Claude subscription, each title call starts the `claude` CLI (a few seconds, a little plan usage).
3. The cheap title models may not be available to a given key/plan. The call then fails quietly and the first-message title stays.
4. The fade relies on hast `position` offsets matching the text; entities and escapes can shift the split by a few characters (cosmetic only). Whether `MDCRenderer` reuses span elements doesn't matter, because the class alternates.
5. The live → saved switch only skips the raw-text frame when the saved text equals the last live text. Otherwise there is one frame of raw text.
6. Disabling mdc's `rehype-raw` path relies on our remark plugin turning HTML into text before rehype runs. P2's unit test must cover this.
7. pi-durable is experimental: check `configure()`'s next-request behaviour against the pinned 1.8.0 in P1's test.
8. A model the user picked in a chat can disappear later (provider changed or reconnected). The next turn then fails with the run error, and the picker shows the stored id until the user picks another model.

### Next
- Connection-down UX (a "Reconnecting…" state in the chat once it lasts more than a few seconds).
- Manual rename (sets `title_auto = 0`).
- Syntax highlighting (shiki) if wanted.
- A sidebar SSE stream if polling ever costs too much.
