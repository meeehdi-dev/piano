# piano

Private single-owner UI over your own **pi**: same sessions as terminal pi, same config. It is a wrapper; it adds no behaviour of its own. Plan and decisions: `PLAN.md`.

## Run (native, no Docker)

```sh
pnpm install && pnpm build
HOST=127.0.0.1 PORT=3000 PIANO_OWNER=you@github PIANO_HOSTS=your-mac.tailXXXXXX.ts.net node .output/server/index.mjs   # foreground; or: pnpm dev
```

- Needs pi (`~/.pi/agent/bin/pi`); paths and the rest of the config are in `.env.example`.
- Data: `~/.piano/piano.sqlite` (project folders, agent order, seen state, icons); the General agent's folder `~/.piano/agents/general` (its `cwd`; instructions = its `AGENTS.md`), other agent folders under `~/.piano/agents/`. Conversations stay in pi's session files; resume one in a terminal with `pi --resume`.
- **Projects = folders:** a project is one local folder under `$HOME` (git or not, not inside `~/.piano`). Add one from the sidebar; removing it leaves the folder alone. Git projects also get worktrees.
- **Agents = pi agent files:** `~/.pi/agent/agents/<name>.md` (the `subagent` extension's format: `name`, `description`, `tools`, `model`, body = the prompt used when called through the subagent tool) plus piano keys `icon`, `cwd` and `mode` (`primary | subagent`, missing = `primary`). The sidebar lists `primary`; `subagent`-only files stay hidden but callable by the model. Chats run in the agent's `cwd`; a primary agent's instructions are that folder's `AGENTS.md`, which pi loads itself (terminal `pi` there reads the same file).
- **Settings modal** (sidebar footer): edits pi's own files under `~/.pi/agent` (or `PI_CODING_AGENT_DIR`): an allow-list of `settings.json` keys (default model/thinking, queue, retry, compaction), `AGENTS.md`, `skills/`, `prompts/` and `agents/`. Other keys and lines are preserved, symlinks are followed, and idle pi processes are released so the next send uses the new config.

### Migrating from the pre-V2 data (one-off)

Stop piano, the pi host (`pkill -f pi-host/host.mjs`) and any dev servers first, then:

```sh
node scripts/migrate-v2.ts                          # dry run, changes nothing
node scripts/migrate-v2.ts --apply                  # backup, then migrate
node scripts/migrate-v2.ts --rollback <backupDir>   # undo (skips files edited since; --force overrides)
```

It copies projects into folders, writes the agent files (General, devops) and marks planner, builder, explorer and reviewer `mode: subagent`.

### Keep it running (launchd user agent)

`deploy/dev.piano.server.plist` has placeholders (`__NODE__`, `__REPO__`, `__HOME__`, `__OWNER__`, `__HOSTS__`); fill them while copying (replace the example owner and host with your own, see `.env.example`):

```sh
mkdir -p ~/Library/Logs/piano ~/Library/LaunchAgents
sed -e "s|__NODE__|$(command -v node)|" -e "s|__REPO__|$PWD|" -e "s|__HOME__|$HOME|g" \
  -e "s|__OWNER__|you@github|" -e "s|__HOSTS__|your-mac.tailXXXXXX.ts.net|" \
  deploy/dev.piano.server.plist > ~/Library/LaunchAgents/dev.piano.server.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.piano.server.plist
```

- Update/restart: `pnpm build && launchctl kickstart -k gui/$(id -u)/dev.piano.server`
- Uninstall: `launchctl bootout gui/$(id -u)/dev.piano.server && rm ~/Library/LaunchAgents/dev.piano.server.plist`
- `PI_CLAUDE_CODE_CONFIG_DIR` points pi-claude-code at `~/.claude` so pi uses your Claude login (without it the provider reports logged out and pi fails with "No API key found"); after changing the plist, re-run the sed + bootout/bootstrap steps.
- piano respawns (up to 3 spawns) a pi that started without a model, which happens when pi's one-time Claude Code auth check fails transiently.
- Pi host: piano starts `pi-host/host.mjs` (detached, shared per data dir) to own the running pi processes, so a turn survives a piano restart. Socket: `~/.piano/pi-host-<version>.sock`; after an update a new host starts and the old one keeps its running runs and exits when they end. Log: `~/.piano/pi-host.log`. Force restart: `pkill -f pi-host/host.mjs` (aborts running turns). It exits after 10 min idle. Two piano instances may share `~/.piano`; chats held by a live other instance are left alone.
- `pi-ext/piano.ts`: piano's own pi extension (the `new_chat` tool: the model starts a chat in a target directly, capped by the shared hop counter; the `send_chat` tool: a chat messages another by id, with a confirm card only after 10 agent hops without you). Loaded with `-e` into pooled pi processes only, and only if the file exists. Keep it import-free: if it fails to load, every piano chat fails to start. Needs no setup; processes started before a deploy get it after they respawn.
- One-time check that `kickstart -k` spares the host: start a turn, `pgrep -f pi-host/host.mjs`, run the kickstart, confirm the same pid is alive and the turn continued. If not, the fallback is a second launchd agent for the host.
- Logs: `tail -f ~/Library/Logs/piano/piano.{out,err}.log`
- Run `sed` from the repo root. The agent's `PATH` is `~/.local/bin:~/.pi/agent/bin:~/.local/share/mise/shims:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin` (the mise shims give pi's children `node` and friends; the absolute `__NODE__` path is only for the program itself).

## Access: Tailscale only

piano binds `127.0.0.1` and has no login. Expose it on your tailnet:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:3000
tailscale serve status
tailscale serve --https=443 off   # undo
```

Before the first `serve`, check in the Tailscale admin console (DNS) that MagicDNS and HTTPS Certificates are enabled. `serve --bg` persists across restarts. Requests are checked against `PIANO_OWNER` / `PIANO_HOSTS`.

## Security model

- There is no login. The only boundary is the Tailscale Serve identity header (`Tailscale-User-Login` must equal `PIANO_OWNER`) plus the `Host` allowlist (`PIANO_HOSTS`).
- Any allowed request gets a shell as the macOS user: pi runs bash, and `/api/files` reads anything under `$HOME`, including `~/.ssh`.
- Local processes and other macOS users can reach `127.0.0.1:3000` and forge these headers. Run piano only on a Mac you fully trust.
- Requests with `Sec-Fetch-Site: cross-site` get 403, so links to piano from other websites fail; open it from a bookmark or a typed URL.
- Never use `tailscale funnel`: it exposes piano to the internet. Keep `HOST=127.0.0.1`.
