# piano: plan (pivot to pi + herdr + Tailscale)

Private single-owner agent UI on the owner's Mac. Nuxt 4 + Nuxt UI, Effect v4 on the server. It drives the user's own **pi** (same sessions, same config), mirrors projects into **herdr**, and is reachable only over **Tailscale**.

## Goal
- Chat with pi from the phone or laptop. Open the same session in the terminal (`pi --resume`, `pi --session <id>`) and back, at any time, without losing or forking history.
- pi's own config is the only source of truth: `~/.pi/agent/settings.json` (claude-code / claude-opus-5-5 / medium), packages (pi-claude-code, ponytail, @shopify/ai-toolkit), `auth.json`, `AGENTS.md`, extensions, skills, `trust.json`.
- Projects = local git repos grouped under a name, mirrored as herdr workspaces/worktrees. Chats can run in a repo or worktree cwd.
- No app login: tailnet-only access, checked by identity header.

**Out of scope:** GitHub cloning (local paths only), multi-user, a custom tool sandbox, editing pi settings/auth from piano, migrating Phase 1 chats (pi-durable), Funnel/public access, E2E tests.

## Removed / kept
| Removed | Why |
|---|---|
| deps `better-auth`, `@better-auth/passkey`, `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, `@earendil-works/chord`, `@piano/pi-claude-code` (workspace) + `postinstall` + `packages:` in `pnpm-workspace.yaml` | pi runs as a subprocess; Tailscale replaces auth |
| `packages/pi-claude-code/`, `docs/spikes/s4-claude.md` | user's pi loads its own pi-claude-code package |
| `Dockerfile`, `.dockerignore`, Coolify part of `README.md`, `.env.example` (rewritten) | runs natively on the Mac |
| `server/services/{Agent,Lease,ModelAccess,Crypto,SetupGate,ClaudeLogin,ClaudeProvider,Chats}.ts`, `server/utils/{auth,claude,session,setupState,modelAccessInput,entries}.ts`, `server/api/{auth,setup,model-access}/**`, `server/api/chats/**` (rewritten) | pi-durable / auth / own credentials gone |
| `app/pages/{login,setup,settings}.vue`, `app/layouts/auth.vue`, `app/components/setup/*`, `app/middleware/auth.global.ts`, `app/utils/auth-client.ts` | no login, no wizard |
| env `BETTER_AUTH_*`, `CREDENTIALS_KEY`, `SETUP_TOKEN`, `CLAUDE_CONFIG_DIR`; `agent_lease`, `model_access`, `chat` tables | – |
| tests `setup`, `claude`, `model-access*`, `agent`, `core` (crypto part), `chats`/`entries` (rewritten) | – |

**Kept:** Nuxt 4, Nuxt UI 4.13, `@nuxtjs/mdc` 0.23.4, `effect` 4.2.0, spk style rules (`app.config.ts`, `main.css`), `ChatText` + `useMarkdown` (markdown + streaming fade), `ChatModelPicker` + `useModels` + `modelLabel`, `ChatStatusDot`, `useChats` + 4 s visible-only polling, `useChatStream` (SSE + reconnect), `cleanTitle`, `runtime.ts` (`run()`, `toHttpError`), `Db.ts` (new schema), `mockups/`.

**New deps: none.** Removal only changes `package.json` + `pnpm-lock.yaml` (orchestrator, slice R0).

## Architecture
| Topic | Decision |
|---|---|
| **pi integration** | **RPC subprocess**, not the SDK. Spawn the user's launcher `~/.pi/agent/bin/pi --mode rpc [--session <file>]` (it execs `install/releases/<current-version>`, so piano follows `pi update` on the next spawn). Own ~150-line JSONL client: split on LF only, never `readline` (rpc.md:52-54), correlate by `id` (rpc.md:37-44), events per json.md. *Why not SDK:* SDK sessions don't load the CLI's built-in codemode / tool_search / MCP extensions (sdk.md:116), so piano would differ from the terminal; extensions are aliased to the host's SDK copy (`dist/core/extensions/loader.js` `getAliases`), so an npm copy drifts from the installed pi on every update; importing from the release dir is untyped internal API; a hung extension or tool would run inside the Nitro process. RPC gives the exact terminal behaviour, a documented protocol, the extension-UI subprotocol (rpc-extension-ui.md) and crash isolation. Cost: one process per *active* session, a few seconds' startup. |
| **Process lifecycle** | One RPC process per session file at most (`Map<file, Proc>`). Spawned on send / model change / pending UI. Closed (stdin EOF, rpc.md:91-95) 60 s after `agent_settled` with no pending dialog; all closed on Nitro `close`. `cwd` = session cwd (`--session` resumes in the session's cwd, sessions.md:16-21; a missing cwd exits with an error, sessions.md:30 → shown as "folder missing"). Child env = piano env **minus `HERDR_*` and `OSC7577_TOKEN`** so the herdr pi integration (`~/.pi/agent/extensions/herdr-agent-state.ts`, enabled only when `HERDR_ENV=1`) never reports piano's children into a pane. |
| **New chat** | Spawn without `--session` in the target cwd; `set_model` / `set_thinking_level` if the picker differs from defaults; `prompt`; `get_state` → `sessionFile`, `sessionId`. The file appears only after the first user message (`session-manager.js` `_persist` / `_hasConversation`). Chat id = pi session id. |
| **Model / thinking** | `get_available_models` (includes claude-code models from the user's pi-claude-code package), cached 10 min from a short-lived `--no-session` process. Thinking levels per model: `['off']` if `!reasoning`, else `off..high` minus levels mapped to `null`, plus `xhigh`/`max` only if `thinkingLevelMap` gives a string (models.md:116-126). Change = RPC `set_model` + `set_thinking_level` → `model_change` / `thinking_level_change` entries; RPC `set_model` never persists to settings.json (rpc-mode.js:385-393, `setModel` persists only with `options.persist`). Defaults for the home picker = settings.json `defaultProvider/defaultModel/defaultThinkingLevel` (read-only). |
| **Reading sessions** | piano parses JSONL itself (session-format.md is the contract): header, `message`, `model_change`, `thinking_level_change`, `session_info`, `compaction`, `branch_summary`, `custom_message(display)`; unknown types ignored. **Active branch = walk `parentId` from the last entry** (that is what `_buildIndex` picks as leaf). Index cached per file by `(size, mtime)`; appended bytes parsed incrementally; size shrink = full reparse + `reset` to the client (pi `_rewriteFile` on migration / empty-file init). |
| **Live view** | Persisted entries: tail the file (`fs.watch` + 1 s stat poll while a stream is open). Partial output: RPC `message_update` deltas (`text_delta`, `thinking_delta`, `toolcall_*`), replaced by `message_end` (json.md:70-99). Same mechanism follows a terminal-owned session (finalized entries only, no deltas). |
| **Concurrency finding** | pi has **no session lock**. `SessionManager` keeps the tree in memory, appends with `appendFileSync`, parents new entries to its *in-memory* leaf, and never re-reads the file (`session-manager.js` `_persist`/`_appendEntry`). Two writers → each process's turns become a separate branch in one file; whichever wrote last becomes the leaf on next load; the other branch is only visible in `/tree`. `_rewriteFile` (migration, fork) truncates and can drop the other writer's lines. A terminal pi never sees piano's appended entries until it reopens the file (`/resume`, `pi --session`). |
| **Concurrency rule** | **One writer per session file.** (1) piano's RPC process lives only while active (above). (2) Terminal owner = `herdr agent list` entry with `agent: "pi"` and `agent_session.value == file` (reported by the installed herdr pi integration v9). (3) Terminal-owned → piano shows it **read-only and follows it**, status from herdr (`working/blocked/idle/done`), composer replaced by "Open in terminal · `pi` in <workspace>". (4) Before spawning, piano re-checks herdr and refuses with 409 if terminal-owned. (5) Before each prompt piano compares file size with what its process last saw; if another writer appended, it closes and respawns so pi reloads the file. (6) Every terminal pi runs inside herdr (owner's rule), so no extra guard for pi outside herdr. If the herdr server is down, ownership can't be checked: piano refuses to send ("herdr offline") rather than guess. (7) Terminal picks up piano's turns on `/resume` (documented in the UI hint). |
| **herdr model** | **(A) piano runs pi via RPC; herdr mirrors layout.** (B) drives the TUI via `agent prompt` / `agent read` / `send-keys`: no token streaming (screen scraping), dialogs and `/model` via key presses, fragile. (A) keeps full streaming and structured dialogs; switching = "Open in terminal": `herdr tab create --workspace <ws> --cwd <cwd> --label <title> --no-focus` → `.result.root_pane.pane_id` → `herdr pane run <pane> "pi --session <id>"` (only when piano holds no process for it). herdr then reports it as terminal-owned and piano goes read-only automatically. |
| **herdr CLI from outside herdr** | Verified: with `env -i HOME PATH`, `herdr workspace list` reaches the default session socket `~/.config/herdr/herdr.sock`. Rules: absolute `HERDR_BIN` (default `~/.local/bin/herdr`); **never pass `--session`** (it "uses or creates" a session); before any call, `herdr session list --json` must show `default.running: true`, otherwise herdr is "offline" (sync skipped, UI says so, nothing fails); `execFile` with a 5 s timeout, parse `.result`, server errors = JSON on stderr exit 1, syntax = exit 2 (SKILL.md); always `--no-focus`; **never** `close`, `remove`, `server stop`, `--trust-repository`, `integration install`; never touch workspaces piano didn't create except reading them. |
| **herdr sync** | Project repo → find workspace with `worktree.repo_root == path && !is_linked_worktree` in `workspace list`, else `workspace create --cwd <path> --label <repo> --no-focus`. New worktree → `worktree create --cwd <repo> --branch <b> --base <ref> --label <b> --no-focus` (herdr owns the path, e.g. `~/.herdr/worktrees/<repo>/<b>`). Worktree list → `worktree list --cwd <repo>`. Nothing about workspaces/worktrees is stored by piano. Agent presence → one server poller of `agent list` every 3 s while any client is connected. |
| **Exposure** | **(b) `tailscale serve` on the Mac's own node** now: `https://mehdis-macbook-pro.tail32b098.ts.net` (the owner reads the URL from Tailscale; no shortcut/naming work). (a) Tailscale Services (`--service=svc:piano`) is rejected: the Mac is an untagged personal node, and Services need a tag-owned host plus admin approval (verify in docs); tagging the laptop changes its ownership and key expiry. (c) A second node named `piano` is not needed. |
| **Exact commands (user actions)** | Once in the admin console: DNS → MagicDNS on (already) + **HTTPS Certificates on**. Then `tailscale serve --bg --https=443 http://127.0.0.1:3000` (persists across restarts), check with `tailscale serve status`. Undo: `tailscale serve --https=443 off`. Client is the Tailscale.app GUI (1.104.7, `/usr/local/bin/tailscale` wraps `/Applications/Tailscale.app/Contents/MacOS/tailscale`); proxying works there (only file/dir serving is restricted in the sandboxed build). |
| **Access check (defense in depth)** | `server/middleware/access.ts`, pure `checkAccess()`: (1) socket peer must be loopback; (2) `Host` ∈ `PIANO_HOSTS` (blocks DNS rebinding); (3) `Tailscale-User-Login` header (added by serve for user-owned clients) must equal `PIANO_OWNER` (`meeehdi-dev@github`); (4) non-GET needs `Sec-Fetch-Site: same-origin` or an `Origin` in `PIANO_HOSTS`, **because the network identity acts like an ambient cookie** (any site opened on the phone could otherwise POST and run bash on the Mac). Dev (`import.meta.dev`) allows `localhost` without the header. Nitro binds `HOST=127.0.0.1`. No other auth. |
| **Run mode** | `pnpm build`, then a launchd **user agent** `deploy/dev.piano.server.plist` (in repo): `ProgramArguments` = absolute node (`~/.local/share/mise/installs/node/lts/bin/node`) + `.output/server/index.mjs`; `WorkingDirectory` = repo; env `NODE_ENV=production HOST=127.0.0.1 PORT=3000 PATH=~/.pi/agent/bin:~/.local/bin:/opt/homebrew/bin:<node bin>:/usr/bin:/bin` (pi-claude-code needs `claude` from `/opt/homebrew/bin`) + piano vars; `RunAtLoad`, `KeepAlive`, logs in `~/Library/Logs/piano/`. Install (user action): copy to `~/Library/LaunchAgents/`, `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.piano.server.plist`; update: `pnpm build && launchctl kickstart -k gui/$(id -u)/dev.piano.server`. Runs in the GUI session as the user, so claude-code's login Keychain works like in the terminal. Alternative: `node .output/server/index.mjs` in a herdr pane. |
| **Data** | pi files = all conversation data. herdr = workspaces/worktrees. piano SQLite `DATA_DIR/piano.sqlite` (default `~/.piano`, 0700) only for what neither stores: projects, repos, seen. Titles = pi session names (`session_info`, shown by `/resume`). |
| **Chats list** | Sidebar "Chats" = sessions whose header `cwd` == `PIANO_CHATS_CWD` (default **`~/code/chats`**, a dedicated folder so it can hold its own `AGENTS.md` with custom instructions; `pi` started there in the terminal shares the same chats). Boot runs `mkdir -p` on it only (never writes files in it). `AGENTS.md` loads without project trust; `.pi/` or `.agents/skills` there need a saved trust decision (`/trust` once in the terminal). Project page = sessions whose cwd is one of its repos or their worktrees. Not all 1 428 sessions. Lookup dir = `~/.pi/agent/sessions/--<cwd with / → ->--/` (session-format.md:11-14; lossy, so the header `cwd` is checked). |
| **Status** | `running` = piano process streaming, or herdr `working`. `blocked` = pending extension dialog, or herdr `blocked`. `done` = last assistant entry newer than `seen_at`. Else `idle`. |
| **Auto title** | After the first settled run, if the session has no name: `pi -p --no-session --no-tools --no-skills --no-context-files --no-prompt-templates --no-mcp --thinking off --model <cheap>` (cwd = tmp dir) with the first user message + first reply (each ≤ 2 000 chars), `cleanTitle`, then RPC `set_session_name`, but only while the session is still unnamed. Cheap model = first available of `claude-code/claude-haiku-*`, `anthropic/claude-haiku-*`, else the session model. A user `/name` always wins. |
| **Principle** | **piano is a UI wrapper over pi: it mimics pi's behaviour and adds none of its own** (no own approvals, trust, tools, prompts or settings). |
| **Tools & dialogs** | Sessions get the user's normal tools (read/bash/edit/write + extensions) on the Mac. pi asks no approval per tool call (security.md:3). Extension dialogs (`select/confirm/input/editor`, rpc-extension-ui.md) appear as an in-chat card; answered via `extension_ui_response`; `timeout` honoured by pi; `notify` → toast; other fire-and-forget calls ignored. RPC can't show the project-trust prompt: saved `trust.json` decisions apply, others follow `defaultProjectTrust` ("ask" → project resources skipped, security.md:75-80) → piano shows "project resources not loaded, run `/trust` in the terminal". |
| **Delete chat** | Only when no process owns it: `/usr/bin/trash <file>` (pi does the same from `/resume`, session-format.md:16-20). |

## Data model (`DATA_DIR/piano.sqlite`, fresh `MIGRATIONS`)
```sql
project(id TEXT PK, name TEXT NOT NULL, created_at INT, updated_at INT)
project_repo(project_id TEXT → project ON DELETE CASCADE, path TEXT NOT NULL, position INT, PRIMARY KEY(project_id, path))
session_seen(session_id TEXT PK, seen_at INT NOT NULL)
```
Repo paths: absolute, must exist and be a git top-level (`git -C <p> rev-parse --show-toplevel` == p). Worktrees, workspaces, sessions, names, models: not stored.

## API (all behind `access.ts`)
| Route | Notes |
|---|---|
| `GET /api/health` | no pi/herdr calls |
| `GET /api/status` | `{ pi: { version }, herdr: 'online'|'offline' }` |
| `GET /api/models` | `ModelOption[]` + `defaults: ChatModel` |
| `GET /api/chats?project=<id>` | `ChatSummary[]` (no param = Chats bucket) |
| `POST /api/chats { text, model?, cwd? }` | `cwd` must be the Chats cwd or a repo/worktree of a project → `{ id }` |
| `GET /api/chats/:id` | `ChatDetail { id, title, cwd, model, owner: 'piano'|'terminal'|null, terminal?: { workspaceId, paneId }, project? }` |
| `GET /api/chats/:id/entries?before=` | active-branch page |
| `GET /api/chats/:id/stream?since=` | SSE `ChatUpdate`; heartbeat 20 s; `reset` on branch change / rewrite |
| `POST /api/chats/:id/messages { text, requestId }` | 409 if terminal-owned. Idle → RPC `prompt`. **Running → queued like pi's Enter while streaming:** RPC `prompt` with `streamingBehavior: "steer"` (delivered after the current assistant turn and its tool calls, before the next model call; rpc-commands.md:20-27, how-pi-works.md:13). Response `{ disposition: 'started'\|'queued'\|'handled' }`. |
| `POST /api/chats/:id/abort` | Like pi's Esc: RPC `clear_queue` then `abort`; returns the cleared queued texts so the composer gets them back (rpc-commands.md:128). |
| `PATCH /api/chats/:id { provider, modelId, thinkingLevel? }` | 409 if terminal-owned |
| `POST /api/chats/:id/seen` | upsert `session_seen` |
| `POST /api/chats/:id/ui { requestId, value? , confirmed?, cancelled? }` | answers a pending dialog |
| `POST /api/chats/:id/open-in-terminal` | herdr tab + `pi --session`; 409 if piano holds a process |
| `DELETE /api/chats/:id` | trash file; 409 if owned |
| `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` | DELETE removes piano rows only, never herdr workspaces |
| `POST /api/projects/:id/worktrees { repo, branch, base }` | herdr `worktree create` |
| `GET /api/repos/suggest` | `repo_root`s from `herdr workspace list` (no fs crawl) |

Shared types (`shared/types/chat.ts`, `project.ts`): `ChatMessage.id` becomes the pi entry id (string) + `seq` (position on the active branch); parts gain `{ type: 'tool', id, name, args, result?, isError? }` (from assistant `toolCall` blocks + `toolResult` messages) and `{ type: 'note', text }` (compaction / branch summary); `ChatLive` gains `tools` and `dialog?: { requestId, method, title, message?, options?, placeholder?, prefill? }`; `ChatStatus` gains `'blocked'`.

## UI changes
- Remove login/setup/settings and the auth middleware. Sidebar footer menu: theme toggle + "pi x.y · herdr online/offline".
- Chat page: tool calls via `UChatTool` (collapsed, name + short arg, result on expand); dialog card above the composer (buttons for select/confirm, field for input/editor, Cancel); notes as muted text; terminal-owned → read-only banner + "Open in terminal" hidden, composer off; `blocked` status.
- Project page `/project/[id]`: repos with their worktrees (herdr), "New worktree" form (branch, base), new-chat composer with a cwd select (repo or worktree), chats list. Projects card in the sidebar lists projects.
- Keep markdown + fade, model picker, status dot, polling, SSE.

## Phase 1.2: layout polish (after the pivot core; copy spk exactly)
| Item | Decision |
|---|---|
| Sidebar cards | `section.rounded-lg.bg-(--ui-bg-panel).p-1` per spk `~/code/spk/app/components/AppSidebar.vue:121`; header row + plus button as `:173-186`. |
| Chats card | Header "Chats" with `+` (replaces the icon button next to the logo). |
| Projects card | Separate card, real projects, `+` opens "New project". No disabled `+`. |
| Logo | Centered, as spk `:118`. |
| Idle status | `i-lucide-message-square` muted (running/blocked/done keep their icons). |
| Main frame | navbar + panel root on base, body panel `lg:rounded-tl-lg` only: spk `ChannelView.vue:496`, `layouts/default.vue:108,144,206-212`. |
| Composer (option A, no editor dep) | One line: textarea + picker + send on the right. On newline or wrap it expands to full width with the actions on their own bottom row, and stays expanded until the text is empty. |

## Slices
| # | Slice | Files (owned) | Depends | Skills | Verify (unit only, no E2E) |
|---|---|---|---|---|---|
| R0 | **Removal + skeleton (orchestrator):** remove deps/files listed above, `pnpm install` (lockfile), `nuxt.config.ts` (drop externals), new `Config.ts` (`DATA_DIR`, `PI_BIN`, `HERDR_BIN`, `PIANO_OWNER`, `PIANO_HOSTS`, `PIANO_CHATS_CWD`), new shared types, `.env.example`, `AGENTS.md` + `README.md` (run mode, tailscale), stub `runtime.ts` (Config + Db), boot plugin without auth, delete obsolete tests | `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `nuxt.config.ts`, `shared/types/*`, `server/services/Config.ts`, `server/utils/runtime.ts`, `server/plugins/boot.ts`, docs, deleted files | – | effect-ts | `pnpm typecheck`, `pnpm test`, `pnpm build`; grep: no `better-auth`/`pi-durable`/`pi-ai` left |
| A | **Access guard** | `server/middleware/access.ts`, `server/utils/access.ts`, `tests/access.test.ts` | R0 | – | unit truth table: loopback × Host × header × owner × method × Sec-Fetch-Site/Origin; dev localhost |
| S | **Session files** (parse, active branch, messages/tool parts, info, incremental tail, shrink → reset, dir encoding) | `server/utils/sessionFile.ts`, `server/services/Sessions.ts`, `tests/session-file.test.ts`, `tests/fixtures/sessions/*.jsonl` | R0 | effect-ts | fixtures: two-writer interleaved branches (leaf = last line), compaction, branch_summary, session_info rename, toolCall + toolResult pairing, partial last line ignored, append then shrink |
| P | **pi RPC** (JSONL client, process pool, idle close, env strip, events → `ChatLive`, dialogs, models + thinking levels, title via `pi -p`) | `server/utils/rpc.ts`, `server/utils/thinking.ts`, `server/services/Pi.ts`, `tests/rpc.test.ts`, `tests/fixtures/fake-pi.mjs` | R0 | effect-ts | fake pi child: U+2028 inside JSON not split, id correlation out of order, `agent_settled` → idle close after timeout, dialog round trip, crash → error status, `HERDR_*`/`OSC7577_TOKEN` absent in child env, `set_model` never followed by a settings write; thinking-level table. Manual (owner): one real turn on claude-code |
| H | **herdr** (exec + parse, offline detection, workspace ensure, worktree create/list, agent presence, open-in-terminal) | `server/services/Herdr.ts`, `tests/herdr.test.ts`, `tests/fixtures/fake-herdr.mjs` | R0 | effect-ts, herdr (read only) | fake bin records argv: never `--session`/`close`/`remove`/`--trust-repository`, always `--no-focus`; offline when `default.running` false or bin missing; stderr JSON error mapped; agent list → `file → {status, paneId}` |
| L0 | **Run mode** | `deploy/dev.piano.server.plist`, `README.md` (run section) | R0 | – | `plutil -lint deploy/dev.piano.server.plist`; manual by owner |
| D | **Db + Projects + wiring** (schema, Projects service, project routes, repos/suggest, `runtime.ts` layers, status route) | `server/services/Db.ts`, `server/services/Projects.ts`, `server/api/projects/**`, `server/api/repos/**`, `server/api/status.get.ts`, `server/utils/runtime.ts`, `tests/projects.test.ts` | A, S, P, H | effect-ts | migrate twice; repo path validation (relative, missing, not toplevel); delete keeps herdr untouched (fake herdr argv); worktree create passes branch/base |
| C | **Chats API** (ownership rule, list/create/get/entries/stream/messages/abort/patch/seen/ui/open-in-terminal/delete, status, auto title, models route) | `server/services/Chats.ts`, `server/api/chats/**`, `server/api/models.get.ts`, `tests/chats.test.ts` | D | effect-ts | fake pi + fake herdr + fixture files: terminal-owned → 409 on send/patch/delete and read-only detail; foreign append → respawn before prompt; status table; title set once, never over a user name; cwd outside Chats/projects → 400; SSE catch-up + `reset` on shrink; send while running → `prompt` with `streamingBehavior: "steer"`; abort → `clear_queue` before `abort`, queued texts returned; herdr offline → send refused |
| U | **UI** (remove auth pages, chat page tools/dialogs/read-only/notes, string ids, sidebar Projects list, project page, status menu) | `app/**` except `app/app.config.ts`, `app/assets/css/main.css` | R0 types (∥ D, C) | nuxt-ui, frontend-design, web-design-guidelines | typecheck; manual: phone via tailnet, stream, tool card, dialog from a test extension, terminal takeover flips to read-only within ~3 s, `/resume` in terminal shows piano's turns |
| 1.2 | **Layout polish** (table above) | `app/layouts/default.vue`, `app/pages/**`, `app/components/chat/*`, `app/app.config.ts`, `app/assets/css/main.css` | U | nuxt-ui, frontend-design, web-design-guidelines | typecheck; manual light/dark, mobile, keyboard focus outline, no borders |

**Order:** R0 → (A ∥ S ∥ P ∥ H ∥ L0) → D → (C ∥ U) → reviewer → 1.2 → reviewer. Only R0 touches `package.json`, lockfile, `nuxt.config.ts`, shared types; only D touches `runtime.ts` after R0. Parallel builders get the file allowlists above and report anything outside instead of editing it. Builders never run mutating `herdr`, `tailscale`, or `launchctl` commands; tests use fake binaries.

## Risks
1. **No locking in pi.** Safety relies on every terminal pi running inside herdr (owner's rule). If that's ever broken: an extra branch in the file, recoverable with `/tree`; `_rewriteFile` during a clash can drop lines.
2. **pi updates:** RPC protocol and session format can change; piano tolerates unknown entry/event types and shows `pi --version` in the menu. Per-model thinking levels are re-derived, not read from pi (check against `get_available_thinking_levels` in P).
3. **Remote shell:** anyone who controls a tailnet device logged in as the owner can run bash on the Mac. Phone loss → remove the device in the admin console. The CSRF/Host checks are load-bearing; keep their tests.
4. **Process cost:** each active session is a pi process (+ the `claude` CLI under pi-claude-code); first token after a cold spawn takes seconds. No cap for now; idle close keeps it bounded.
5. **Mac availability:** LaunchAgents start only after login; a sleeping Mac is unreachable from the phone. Power settings are the owner's call.
6. **herdr version drift:** JSON field names (`agent_session.value`, `worktree.repo_root`) come from herdr 0.9.5 / pi integration v9; on parse failure herdr counts as offline (piano keeps working, ownership falls back to the warning).
7. **Large sessions:** active-branch parse needs the whole file; LRU of parsed indexes (e.g. 20 files) bounds memory.
8. Phase 1 chats in `data/durable.sqlite` are not migrated (left on disk; delete by hand).

## Open questions (recommended answer first)
1. ~~"piano" on the phone~~ **Decided:** not needed; the owner uses the Mac's tailnet URL.
2. ~~Chats bucket cwd~~ **Decided:** `~/code/chats` (own `AGENTS.md`).
3. ~~Ownership without herdr~~ **Decided:** ignored; pi never runs outside herdr.
4. **Project trust in RPC:** recommend relying on `trust.json` (+ a hint); never pass `--approve`.
5. **Repos:** deferred ("we'll see later"). Build local paths only for now; cloning is not planned.
6. ~~Send while running~~ **Decided:** like pi: queued as a steer for the next turn; queued messages shown as pending bubbles under the live reply; Stop = `clear_queue` + `abort`, texts back in the composer.
7. ~~Tool approval~~ **Decided:** mimic pi (no approvals by default); piano surfaces whatever dialogs pi/extensions raise.
8. ~~Phase 1 data~~ **Decided:** drop `data/` (no migration); R0 deletes it.

---

## History (superseded)
- **Phase 1** built: passkey-only better-auth with a setup-code gate and 4-step wizard; in-app Claude subscription login (`claude auth login` under a PTY) + vendored pi-claude-code; API-key access encrypted with `CREDENTIALS_KEY`; pi-durable Harness with an SQLite lease; chats API with SSE; Dockerfile for Coolify.
- **Phase 1.1** built: composer model + thinking picker, markdown with streaming fade (`@nuxtjs/mdc`), sidebar idle/running/done status with polling, AI titles, icon New-chat button, live header title.
- **Removed by the pivot:** auth, wizard, Claude login, own credentials and model access, pi-durable/lease, vendored pi-claude-code, Docker/Coolify. **Kept:** the 1.1 UI pieces, style rules, Effect runtime shape, SSE client.
