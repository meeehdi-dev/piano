# piano: plan (pi + Tailscale)

Private single-owner agent UI on the owner's Mac. Nuxt 4 + Nuxt UI, Effect v4 on the server. It drives the user's own **pi** (same sessions, same config), and is reachable only over **Tailscale**.

## Goal
- Chat with pi from the phone or laptop. Continue a chat in the terminal with `pi --resume` (taking turns, see Concurrency rule).
- pi's own config is the only source of truth: `~/.pi/agent/settings.json` (claude-code / claude-opus-5-5 / medium), packages (pi-claude-code, ponytail, @shopify/ai-toolkit), `auth.json`, `AGENTS.md`, extensions, skills, `trust.json`.
- Projects = local git repos grouped under a name. Chats can run in a repo cwd (worktrees are back via `git worktree`: Move to worktree forks a repo chat into one).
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
| **Process lifecycle** | One RPC process per session file at most (`Map<file, Proc>`). Spawned on send / model change / pending UI. Closed (stdin EOF, rpc.md:91-95) 60 s after `agent_settled` with no pending dialog; all closed on Nitro `close`. **Pi host:** pooled processes are owned by the pi host (`pi-host/host.mjs`, plain Node, no deps, outside `server/` so Nitro doesn't bundle/watch it); piano talks to it over `DATA_DIR/pi-host.sock` (0600) with a JSONL relay. On server reload/restart piano reattaches running children and rebuilds live state from the host's replay buffer; the Nitro `close` hook detaches instead of closing. Models/fork/title one-shots stay direct spawns; the trust check and the 60 s idle close stay in piano. Falls back to direct spawn if the host is unavailable or its version differs (the old host is retired and exits when it has no children). `cwd` = session cwd (`--session` resumes in the session's cwd, sessions.md:16-21; a missing cwd exits with an error, sessions.md:30 → shown as "folder missing"). Child env = piano env **minus `HERDR_*` and `OSC7577_TOKEN`** (hygiene: if piano is started in a herdr pane, its children don't report there). |
| **New chat** | Spawn without `--session` in the target cwd; `set_model` / `set_thinking_level` if the picker differs from defaults; `prompt`; `get_state` → `sessionFile`, `sessionId`. The file appears only after the first user message (`session-manager.js` `_persist` / `_hasConversation`). Chat id = pi session id. |
| **Model / thinking** | `get_available_models` (includes claude-code models from the user's pi-claude-code package), cached 10 min from a short-lived `--no-session` process. Thinking levels per model: `['off']` if `!reasoning`, else `off..high` minus levels mapped to `null`, plus `xhigh`/`max` only if `thinkingLevelMap` gives a string (models.md:116-126). Change = RPC `set_model` + `set_thinking_level` → `model_change` / `thinking_level_change` entries; RPC `set_model` never persists to settings.json (rpc-mode.js:385-393, `setModel` persists only with `options.persist`). Defaults for the home picker = settings.json `defaultProvider/defaultModel/defaultThinkingLevel` (read-only). |
| **Reading sessions** | piano parses JSONL itself (session-format.md is the contract): header, `message`, `model_change`, `thinking_level_change`, `session_info`, `compaction`, `branch_summary`, `custom_message(display)`; unknown types ignored. **Active branch = walk `parentId` from the last entry** (that is what `_buildIndex` picks as leaf). Index cached per file by `(size, mtime)`; appended bytes parsed incrementally; size shrink = full reparse + `reset` to the client (pi `_rewriteFile` on migration / empty-file init). |
| **Live view** | Persisted entries: tail the file (`fs.watch` + 1 s stat poll while a stream is open). Partial output: RPC `message_update` deltas (`text_delta`, `thinking_delta`, `toolcall_*`), replaced by `message_end` (json.md:70-99). |
| **Concurrency finding** | pi has **no session lock**. `SessionManager` keeps the tree in memory, appends with `appendFileSync`, parents new entries to its *in-memory* leaf, and never re-reads the file (`session-manager.js` `_persist`/`_appendEntry`). Two writers → each process's turns become a separate branch in one file; whichever wrote last becomes the leaf on next load; the other branch is only visible in `/tree`. `_rewriteFile` (migration, fork) truncates and can drop the other writer's lines. A terminal pi never sees piano's appended entries until it reopens the file (`/resume`, `pi --session`). |
| **Concurrency rule** | No detection of a terminal pi on the same file. **Taking turns is safe:** before each prompt piano compares file size with what its process last saw; if another writer appended, it closes and respawns so pi reloads the file. The terminal sees piano's turns after `/resume`. **Simultaneous use is undetected:** an extra branch (recover via `/tree`); a rare `_rewriteFile` clash can lose lines. Rule: don't `pi --session <id>` a chat while piano is running it. piano's RPC process lives only while active (above). |
| **Exposure** | **(b) `tailscale serve` on the Mac's own node** now: `https://mehdis-macbook-pro.tail32b098.ts.net` (the owner reads the URL from Tailscale; no shortcut/naming work). (a) Tailscale Services (`--service=svc:piano`) is rejected: the Mac is an untagged personal node, and Services need a tag-owned host plus admin approval (verify in docs); tagging the laptop changes its ownership and key expiry. (c) A second node named `piano` is not needed. |
| **Exact commands (user actions)** | Once in the admin console: DNS → MagicDNS on (already) + **HTTPS Certificates on**. Then `tailscale serve --bg --https=443 http://127.0.0.1:3000` (persists across restarts), check with `tailscale serve status`. Undo: `tailscale serve --https=443 off`. Client is the Tailscale.app GUI (1.104.7, `/usr/local/bin/tailscale` wraps `/Applications/Tailscale.app/Contents/MacOS/tailscale`); proxying works there (only file/dir serving is restricted in the sandboxed build). |
| **Access check (defense in depth)** | `server/middleware/access.ts`, pure `checkAccess()`: (1) socket peer must be loopback; (2) `Host` ∈ `PIANO_HOSTS` (blocks DNS rebinding); (3) `Tailscale-User-Login` header (added by serve for user-owned clients) must equal `PIANO_OWNER` (`meeehdi-dev@github`); (4) non-GET needs `Sec-Fetch-Site: same-origin` or an `Origin` in `PIANO_HOSTS`, **because the network identity acts like an ambient cookie** (any site opened on the phone could otherwise POST and run bash on the Mac). Dev (`import.meta.dev`) allows `localhost` without the header. Nitro binds `HOST=127.0.0.1`. No other auth. |
| **Run mode** | `pnpm build`, then a launchd **user agent** `deploy/dev.piano.server.plist` (in repo): `ProgramArguments` = absolute node (`~/.local/share/mise/installs/node/lts/bin/node`) + `.output/server/index.mjs`; `WorkingDirectory` = repo; env `NODE_ENV=production HOST=127.0.0.1 PORT=3000 PATH=~/.pi/agent/bin:~/.local/bin:/opt/homebrew/bin:<node bin>:/usr/bin:/bin` (pi-claude-code needs `claude` from `/opt/homebrew/bin`) + piano vars; `RunAtLoad`, `KeepAlive`, logs in `~/Library/Logs/piano/`. Install (user action): copy to `~/Library/LaunchAgents/`, `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.piano.server.plist`; update: `pnpm build && launchctl kickstart -k gui/$(id -u)/dev.piano.server`. Runs in the GUI session as the user, so claude-code's login Keychain works like in the terminal. Alternative: `node .output/server/index.mjs` in a plain terminal. **Pi host:** piano starts it detached (dev and production), shared per `DATA_DIR`; log `DATA_DIR/pi-host.log`; force restart with `pkill -f pi-host/host.mjs` (aborts running turns); the host reaps unattached idle children and exits after 10 min idle. |
| **Data** | pi files = all conversation data. piano SQLite `DATA_DIR/piano.sqlite` (default `~/.piano`, 0700) only for what pi doesn't store: projects, repos, seen, icons. Titles = pi session names (`session_info`, shown by `/resume`). |
| **Chats list** | Sidebar "Chats" = sessions whose header `cwd` == `PIANO_CHATS_CWD` (default **`~/.piano/chats`**, next to `DATA_DIR/piano.sqlite`). It has its own hand-written `AGENTS.md` with custom instructions. *Why outside any repo:* pi loads `AGENTS.md`/`CLAUDE.md` from the cwd and every ancestor (`resource-loader.js` `loadProjectContextFiles`; docs/configuration.md "Context files") and project `.agents/skills` up to the repo root, so a folder inside the piano repo would inherit piano's dev `AGENTS.md` and skills; `~/.piano`, `~`, `~/code` have none. Boot runs `mkdir -p` on it only (never writes files). `AGENTS.md` loads without project trust; `.pi/` or `.agents/skills` there would need a saved trust decision. Chats are listed by cwd; there is no code for terminal-started sessions (`pi` in that folder shares the same chats). Session dir = `--Users-mehdi-.piano-chats--`. Old `~/code/chats` sessions are not migrated (files stay in `~/.pi/agent/sessions/--Users-mehdi-code-chats--/`). Project page = sessions whose cwd is one of its repos. Not all 1 428 sessions. Lookup dir = `~/.pi/agent/sessions/--<cwd with / → ->--/` (session-format.md:11-14; lossy, so the header `cwd` is checked). |
| **Status** | `running` = piano process streaming. `blocked` = pending extension dialog. `done` = last assistant entry newer than `seen_at`. Else `idle`. |
| **Auto title** | After the first settled run, if the session has no name: `pi -p --no-session --no-tools --no-skills --no-context-files --no-prompt-templates --no-mcp --thinking off --model <cheap>` (cwd = tmp dir) with the first user message + first reply (each ≤ 2 000 chars), `cleanTitle`, then RPC `set_session_name`, but only while the session is still unnamed. Cheap model = first available of `claude-code/claude-haiku-*`, `anthropic/claude-haiku-*`, else the session model. A user `/name` always wins. The same call also asks for a lucide icon (line 2), validated against `@iconify-json/lucide` and stored in piano's SQLite `chat_icon` (pi files untouched). |
| **Principle** | **piano is a UI wrapper over pi: it mimics pi's behaviour and adds none of its own** (no own approvals, trust, tools, prompts or settings). |
| **Decisions** | Chat icons are a deliberate small exception to "adds none of its own": display-only, stored in piano's SQLite, pi files untouched, chosen in the existing title call. Creating git worktrees (Move to worktree) is a deliberate exception: piano runs `git worktree add`; the session move itself is pi's `--fork`. Done chime is a deliberate UI-only exception: WebAudio, plays on any finish (running/blocked → done/idle) including the open chat, mute persisted in localStorage `piano:mute`. The chats list therefore polls while the tab is hidden (4 s); other polls pause. Usage limits (5h/7d) are read from pi-claude-code rate-limit diagnostics in session files (newest across listed chats; maybe the API later). Project folders (`DATA_DIR/projects/<id>`, project-level chats; folders of deleted projects stay and show in the Chats card) are a deliberate exception like the Chats bucket. `chat_active` (sidebar active list) is piano UI state, a deliberate exception like `session_seen`. Manual chat name/icon edit and Regenerate (title-suggestion) are deliberate UI features over pi's `set_session_name`; the manual icon wins over auto-title. Pi host: started by piano in dev and prod (no extra plist for now; fallback = a second launchd agent if `kickstart -k` kills it); one host shared per `DATA_DIR`; processes that exit while piano is down are not remembered. |
| **Tools & dialogs** | Sessions get the user's normal tools (read/bash/edit/write + extensions) on the Mac. pi asks no approval per tool call (security.md:3). Extension dialogs (`select/confirm/input/editor`, rpc-extension-ui.md) appear as an in-chat card; answered via `extension_ui_response`; `timeout` honoured by pi; `notify` → toast; other fire-and-forget calls ignored. Project trust: see **Project trust** row. |
| **Project trust** | pi can't show its trust prompt over RPC (`main.js:693`: `hasUI` only for interactive; RPC + `ask` → project resources silently skipped, security.md:75-80). **piano asks instead, before spawning pi, with pi's own rules and store:** import `hasTrustRequiringProjectResources` + `ProjectTrustStore` (public exports of `@earendil-works/pi-coding-agent`, `dist/index.d.ts:28`) from the **installed** release (`~/.pi/agent/install/releases/<install/current-version>/…/dist/index.js`, dynamic import, re-resolved after `pi update`). Ask only when: resources need trust **and** no saved decision for the cwd or a parent (`store.get(cwd) === null`) **and** no `defaultProjectTrust` other than `ask` in `~/.pi/agent/settings.json`, and no session-only choice cached for this cwd. Dialog = pi's prompt text + options (`project-trust.js:5-7`, `trust-manager.js:46-76`): **Trust**, **Trust parent folder (<parent>)**, **Trust (this session only)**, **Do not trust**, **Do not trust (this session only)**. Remembered choices are written with pi's locked writer `store.setMany(updates)` (same updates pi writes, e.g. parent trust also clears the child key), so terminal pi sees them too. Session-only choices → spawn with `--approve` / `--no-approve` for that cwd until piano restarts (in memory). Verified on this Mac: `~/.piano/chats` needs none (only `AGENTS.md`, loads without trust), `~/code/piano` needs a decision, `~/code/spk` already trusted. |
| **Delete chat** | Only when no process owns it: `/usr/bin/trash <file>` (pi does the same from `/resume`, session-format.md:16-20). |

## Data model (`DATA_DIR/piano.sqlite`, fresh `MIGRATIONS`)
```sql
project(id TEXT PK, name TEXT NOT NULL, icon TEXT, created_at INT, updated_at INT)
project_repo(project_id TEXT → project ON DELETE CASCADE, path TEXT NOT NULL, position INT, PRIMARY KEY(project_id, path))
session_seen(session_id TEXT PK, seen_at INT NOT NULL)
chat_icon(session_id TEXT PK, icon TEXT NOT NULL)
repo_worktree(repo TEXT, path TEXT, branch TEXT, PRIMARY KEY(repo, path))  -- remembers worktrees so chats in removed worktrees stay listed
chat_active(session_id TEXT PRIMARY KEY, at INTEGER)  -- sidebar active list; set on create/send, cleared by close; copied on move, dropped on delete
(project folder: no table; `DATA_DIR/projects/<id>`, created on first chat there)
```
Repo paths: absolute, must exist and be a git top-level (`git -C <p> rev-parse --show-toplevel` == p). Sessions, names, models: not stored.

## API (all behind `access.ts`)
| Route | Notes |
|---|---|
| `GET /api/health` | no pi calls |
| `GET /api/status` | `{ pi: { version, found }, chatsCwd }` (`no-store`; version cached 60 s) |
| `GET /api/fs/list?path=&hidden=1` | subfolders only (never files); path must resolve (realpath) under `$HOME`, symlinks kept only if they stay inside; `.git` never listed; `hidden=1` adds dot-folders; 1000 cap (`truncated`) |
| `GET /api/icons` | sorted lucide icon names (`private, max-age=86400`) |
| `GET /api/models` | `ModelOption[]` + `defaults: ChatModel` |
| `GET /api/chats?project=<id>` | `ChatSummary[]`. No param = ALL chats, tagged `cwd`/`repo`/`branch`/`missing`/`project` (project folder chats)/`active`; `?project=` = that project's repo + worktree chats. |
| `POST /api/chats { text, model?, cwd? }` | `cwd` must be the Chats cwd, a project's own folder or a repo of a project (worktree cwds rejected) → `{ id }` |
| `POST /api/chats/:id/worktree { branch }` | → `{ id }`. 400: not a repo chat, invalid or existing branch (incl. a worktree another chat made), git error. 409: delete while moving (`This chat is moving`), chat in use, folder exists, move running (send/patch/ui answer on a moving chat → 409 `This chat is moving to a worktree`); trust flow as for create/send. |
| `PATCH /api/chats/:id` | Body with `provider` → model patch (returns the model). Otherwise `{ name?, icon? }` (name 1-200 chars; icon lucide or `null` = clear) → `{ ok: true }`. A rename sets the pi session name (trust flow as for send); icon-only spawns nothing. 400 bad name/icon, 409 while moving. |
| `POST /api/chats/:id/move { cwd }` | Fork into the Chats folder, a project folder or a project repo (not worktrees, not the current cwd) → `{ id }`. Old chat trashed; icon/seen/active copied. 400 bad cwd, 409 running/moving. |
| `DELETE /api/chats/:id/active` | Remove from the sidebar active list → 204. |
| `POST /api/chats/:id/title-suggestion` | → `{ title?, icon? }` from the first exchange (cheapest model). Writes nothing; 400 when the chat has no message. |
| `GET /api/chats/:id` | `ChatDetail { id, title, cwd, model, project? }` |
| `GET /api/chats/:id/entries?before=` | active-branch page |
| `GET /api/chats/:id/stream?since=` | SSE `ChatUpdate`; heartbeat 20 s; `reset` on branch change / rewrite |
| `POST /api/chats/:id/messages { text, requestId }` | Idle → RPC `prompt`. **Running → queued like pi's Enter while streaming:** RPC `prompt` with `streamingBehavior: "steer"` (delivered after the current assistant turn and its tool calls, before the next model call; rpc-commands.md:20-27, how-pi-works.md:13). Response `{ disposition: 'started'\|'queued'\|'handled' }`. |
| `POST /api/chats/:id/abort` | Like pi's Esc: RPC `clear_queue` then `abort`; returns the cleared queued texts so the composer gets them back (rpc-commands.md:128). |
| `PATCH /api/chats/:id { provider, modelId, thinkingLevel? }` | – |
| `POST /api/chats/:id/seen` | upsert `session_seen` |
| `POST /api/chats/:id/ui { requestId, value? , confirmed?, cancelled? }` | answers a pending dialog |
| `GET /api/trust?cwd=` | `{ required: boolean, cwd, parent?, prompt }` (pi's wording) |
| `POST /api/trust { cwd, choice: 'trust'\|'trust_parent'\|'trust_session'\|'deny'\|'deny_session' }` | saves via `ProjectTrustStore.setMany` or caches the session-only choice. Chat create/send return **409 `trust_required`** when a decision is needed; the UI shows the dialog, posts the choice, then retries. |
| `DELETE /api/chats/:id` | trash file; 409 only if piano holds a process for it |
| `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id` | POST takes `icon?`; PATCH `{ name?, icon? }`; DELETE removes piano rows only |
| `POST /api/projects/:id/repos { path }`, `DELETE /api/projects/:id/repos?path=` | add / remove a repo (path validated); both return the updated project |

Shared types (`shared/types/chat.ts`, `project.ts`): `ChatMessage.id` becomes the pi entry id (string) + `seq` (position on the active branch); parts gain `{ type: 'tool', id, name, args, result?, isError? }` (from assistant `toolCall` blocks + `toolResult` messages) and `{ type: 'note', text }` (compaction / branch summary); `ChatLive` gains `tools` and `dialog?: { requestId, method, title, message?, options?, placeholder?, prefill? }`; `ChatStatus` gains `'blocked'`.

## UI changes
- Remove login/setup/settings and the auth middleware. Sidebar footer menu: theme toggle + "pi x.y".
- Chat page: tool calls via `UChatTool` (collapsed, name + short arg, result on expand); dialog card above the composer (buttons for select/confirm, field for input/editor, Cancel); notes as muted text; `blocked` status.
- Project page `/project/[id]`: repos (added via the `RepoPicker` folder browser, or a typed absolute path as fallback), new-chat composer with a repo select, chats list. Project ⋯ menu: Edit / Add repo… / Delete. Right-click context menus on sidebar items. Collapsed rail. Projects card in the sidebar lists projects.
- Sidebar groups project → repo rows (always shown; `+` opens `/project/:id?cwd=`) → chats, including worktree chats (branch tag, `(removed)`). Repo chats have ⋯ / right-click with Move to worktree… + Delete; other chats keep the trash button. Collapsed rail unchanged (bucket chats + projects).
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

## Worktrees (Move to worktree)
- Location `DATA_DIR/worktrees/<repo>/<branch with / → ->`. Branch from the title slug, validated: no leading `-`, `git check-ref-format --branch`, must not exist.
- `git worktree add -b <b> <path> HEAD`; uncommitted changes stay in the main repo.
- Fork: `pi --mode rpc --fork <old file>` in the worktree (pi writes the new session, `parentSession` = old). Old chat trashed, icon copied. A `TrustRequired` retry reuses the worktree (also after a server restart, if it is recorded in `repo_worktree` and has no sessions yet).
- Removed worktrees are listed as "(removed)": send fails, delete works. `git worktree list` cached 10 s per repo.
- Known limitation: branches mapping to the same folder (`a/b` vs `a-b`) → 409.
- Known limitation: two repos with the same folder name share `worktrees/<name>/`; a second move on the same branch → 409.

## Slices
| # | Slice | Files (owned) | Depends | Skills | Verify (unit only, no E2E) |
|---|---|---|---|---|---|
| R0 | **Removal + skeleton (orchestrator):** remove deps/files listed above, `pnpm install` (lockfile), `nuxt.config.ts` (drop externals), new `Config.ts` (`DATA_DIR`, `PI_BIN`, `PIANO_OWNER`, `PIANO_HOSTS`, `PIANO_CHATS_CWD`), new shared types, `.env.example`, `AGENTS.md` + `README.md` (run mode, tailscale), stub `runtime.ts` (Config + Db), boot plugin without auth, delete obsolete tests | `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `nuxt.config.ts`, `shared/types/*`, `server/services/Config.ts`, `server/utils/runtime.ts`, `server/plugins/boot.ts`, docs, deleted files | – | effect-ts | `pnpm typecheck`, `pnpm test`, `pnpm build`; grep: no `better-auth`/`pi-durable`/`pi-ai` left |
| A | **Access guard** | `server/middleware/access.ts`, `server/utils/access.ts`, `tests/access.test.ts` | R0 | – | unit truth table: loopback × Host × header × owner × method × Sec-Fetch-Site/Origin; dev localhost |
| S | **Session files** (parse, active branch, messages/tool parts, info, incremental tail, shrink → reset, dir encoding) | `server/utils/sessionFile.ts`, `server/services/Sessions.ts`, `tests/session-file.test.ts`, `tests/fixtures/sessions/*.jsonl` | R0 | effect-ts | fixtures: two-writer interleaved branches (leaf = last line), compaction, branch_summary, session_info rename, toolCall + toolResult pairing, partial last line ignored, append then shrink |
| P | **pi RPC** (JSONL client, process pool, idle close, env strip, events → `ChatLive`, dialogs, models + thinking levels, title via `pi -p`, **trust check + store + `--approve`/`--no-approve` for session-only**) | `server/utils/rpc.ts`, `server/utils/thinking.ts`, `server/services/Pi.ts`, `server/services/Trust.ts`, `server/api/trust/**`, `tests/trust.test.ts`, `tests/rpc.test.ts`, `tests/fixtures/fake-pi.mjs` | R0 | effect-ts | fake pi child: U+2028 inside JSON not split, id correlation out of order, `agent_settled` → idle close after timeout, dialog round trip, crash → error status, `HERDR_*`/`OSC7577_TOKEN` absent in child env, `set_model` never followed by a settings write; thinking-level table; trust: ask only when needed + undecided (temp HOME with `.pi/settings.json`, saved parent decision, `defaultProjectTrust: always`), `trust_parent` writes parent and clears child via a temp agent dir, session-only → `--approve`/`--no-approve` in argv. Manual (owner): one real turn on claude-code |
| H | ~~herdr~~ **Superseded:** herdr removed; piano depends only on pi. | – | – | – | – |
| H1 | **Pi host** (`pi-host/host.mjs`, socket, replay buffer, retire/idle exit) | `pi-host/host.mjs`, `tests/pi-host.test.ts` | P | – | **done** |
| H2 | **Host client + pool** (`piHost.ts`, `Pi.ts` host option, ready, detachAll, fallback) | `server/utils/piHost.ts`, `server/services/Pi.ts`, `server/utils/runtime.ts` | H1 | effect-ts | **done** |
| H3 | **Docs** | `PLAN.md`, `README.md` | H1, H2 | – | **done** |
| L0 | **Run mode** | `deploy/dev.piano.server.plist`, `README.md` (run section) | R0 | – | `plutil -lint deploy/dev.piano.server.plist`; manual by owner |
| D | **Db + Projects + wiring** (schema, Projects service, project routes, `runtime.ts` layers, status route) | `server/services/Db.ts`, `server/services/Projects.ts`, `server/api/projects/**`, `server/api/status.get.ts`, `server/utils/runtime.ts`, `tests/projects.test.ts` | A, S, P | effect-ts | migrate twice; repo path validation (relative, missing, not toplevel) |
| C | **Chats API** (list/create/get/entries/stream/messages/abort/patch/seen/ui/delete, status, auto title, models route) | `server/services/Chats.ts`, `server/api/chats/**`, `server/api/models.get.ts`, `tests/chats.test.ts` | D | effect-ts | fake pi + fixture files: delete → 409 while piano holds the process; foreign append → respawn before prompt; status table; title set once, never over a user name; cwd outside Chats/projects → 400; SSE catch-up + `reset` on shrink; send while running → `prompt` with `streamingBehavior: "steer"`; abort → `clear_queue` before `abort`, queued texts returned |
| U | **UI** (remove auth pages, chat page tools/dialogs/notes, string ids, sidebar Projects list, project page (no worktrees/suggestions), status menu) | `app/**` except `app/app.config.ts`, `app/assets/css/main.css` | R0 types (∥ D, C) | nuxt-ui, frontend-design, web-design-guidelines | typecheck; manual: phone via tailnet, stream, tool card, dialog from a test extension, `/resume` in terminal shows piano's turns |
| 1.2 | **Layout polish** (table above) | `app/layouts/default.vue`, `app/pages/**`, `app/components/chat/*`, `app/app.config.ts`, `app/assets/css/main.css` | U | nuxt-ui, frontend-design, web-design-guidelines | typecheck; manual light/dark, mobile, keyboard focus outline, no borders |
| W | **Worktrees** (git utils, `repo_worktree`, list tagging, `moveToWorktree` + route, `--fork`, sidebar repo rows + ⋯ menu + dialogs) | G/P/C/U1/U2/D sub-slices: `server/utils/git.ts`, `Db.ts`, `Projects.ts`, `Pi.ts`, `Chats.ts`, `server/api/chats/[id]/worktree.post.ts`, `app/components/ChatRow.vue`, `RowActionDialogs.vue`, `app/layouts/default.vue`, docs | A, S, P, D, C, U | effect-ts, nuxt-ui | **done** |

**Order:** R0 → (A ∥ S ∥ P ∥ L0) → D → (C ∥ U) → reviewer → 1.2 → reviewer. Only R0 touches `package.json`, lockfile, `nuxt.config.ts`, shared types; only D touches `runtime.ts` after R0. Parallel builders get the file allowlists above and report anything outside instead of editing it. Builders never run mutating `tailscale`, or `launchctl` commands; tests use fake binaries.

## Risks
1. **No locking in pi, no detection in piano.** Taking turns is safe; simultaneous use of one session by piano and a terminal pi gives an extra branch (recover via `/tree`), and a rare `_rewriteFile` clash can lose lines. Rule: don't `pi --session <id>` a chat while piano runs it.
2. **pi updates:** RPC protocol and session format can change; piano tolerates unknown entry/event types and shows `pi --version` in the menu. Per-model thinking levels are re-derived, not read from pi (check against `get_available_thinking_levels` in P).
3. **Remote shell:** anyone who controls a tailnet device logged in as the owner can run bash on the Mac. Phone loss → remove the device in the admin console. The CSRF/Host checks are load-bearing; keep their tests.
4. **Process cost:** each active session is a pi process (+ the `claude` CLI under pi-claude-code); first token after a cold spawn takes seconds. No cap for now; idle close keeps it bounded.
5. **Mac availability:** LaunchAgents start only after login; a sleeping Mac is unreachable from the phone. Power settings are the owner's call.
6. **Large sessions:** active-branch parse needs the whole file; LRU of parsed indexes (e.g. 20 files) bounds memory.
7. Phase 1 chats in `data/durable.sqlite` are not migrated (left on disk; delete by hand).
8. **`--fork` under RPC** is verified in pi code only (`main.js:329-342`), pending the owner's manual check below.
9. **Sidebar polling** runs `git worktree list` per repo (10 s cache).
10. **Pi host:** a host crash or forced restart aborts running turns; the host may run old code until it goes idle; whether `launchctl kickstart -k` spares the detached host is unverified (owner check below).

**Owner manual check (worktrees):** one real move; then: a new `.jsonl` under `~/.pi/agent/sessions/--Users-mehdi-.piano-worktrees-<repo>-<branch>--/`; its header `cwd` = worktree, `parentSession` = old file; old file in Trash; chat listed under the repo with a branch tag, history kept, `pwd` runs in the worktree; `git status` in the repo still shows the uncommitted changes, `git worktree list` shows the new one.

**Owner manual check (pi host):** start a turn, `pgrep -f pi-host/host.mjs`, `launchctl kickstart -k gui/$(id -u)/dev.piano.server`; confirm the same pid is alive and the turn continued.

## Open questions (recommended answer first)
1. ~~"piano" on the phone~~ **Decided:** not needed; the owner uses the Mac's tailnet URL.
2. ~~Chats bucket cwd~~ **Decided:** `~/.piano/chats` (own `AGENTS.md`, outside any repo; see **Chats list**).
3. ~~Ownership without herdr~~ **Decided:** no detection, take turns. Chats are listed by cwd; no code for terminal-started sessions.
4. ~~Project trust in RPC~~ **Decided:** piano shows pi's trust dialog itself (see **Project trust** row) and writes decisions with pi's own `ProjectTrustStore`; `--approve`/`--no-approve` only for session-only choices.
5. **Repos:** deferred ("we'll see later"). Build local paths only for now; cloning is not planned.
6. ~~Send while running~~ **Decided:** like pi: queued as a steer for the next turn; queued messages shown as pending bubbles under the live reply; Stop = `clear_queue` + `abort`, texts back in the composer.
7. ~~Tool approval~~ **Decided:** mimic pi (no approvals by default); piano surfaces whatever dialogs pi/extensions raise.
8. ~~Phase 1 data~~ **Decided:** drop `data/` (no migration); R0 deletes it.

---

## History (superseded)
- **Phase 1** built: passkey-only better-auth with a setup-code gate and 4-step wizard; in-app Claude subscription login (`claude auth login` under a PTY) + vendored pi-claude-code; API-key access encrypted with `CREDENTIALS_KEY`; pi-durable Harness with an SQLite lease; chats API with SSE; Dockerfile for Coolify.
- **Phase 1.1** built: composer model + thinking picker, markdown with streaming fade (`@nuxtjs/mdc`), sidebar idle/running/done status with polling, AI titles, icon New-chat button, live header title.
- **herdr removed** (piano depends only on pi). **Worktrees** returned via `git worktree`: Move to worktree creates one, forks the chat into it with `pi --fork`, remembers it in `repo_worktree`. Chats folder moved from `~/code/chats` to `~/.piano/chats`; old sessions stay in pi's sessions dir, not migrated.
- **Removed by the pivot:** auth, wizard, Claude login, own credentials and model access, pi-durable/lease, vendored pi-claude-code, Docker/Coolify. **Kept:** the 1.1 UI pieces, style rules, Effect runtime shape, SSE client.
