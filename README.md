# piano

Private single-owner UI over your own **pi**: same sessions as terminal pi, same config. It is a wrapper; it adds no behaviour of its own. Plan and decisions: `PLAN.md`.

## Run (native, no Docker)

```sh
pnpm install && pnpm build
HOST=127.0.0.1 PORT=3000 node .output/server/index.mjs   # foreground; or: pnpm dev
```

- Needs pi (`~/.pi/agent/bin/pi`); paths and the rest of the config are in `.env.example`.
- Data: `~/.piano/piano.sqlite` (projects, repos, agents, seen state, icons); chats folder `~/.piano/chats` (cwd of the built-in General agent, no prompt unless you add an `AGENTS.md`); agent folders `~/.piano/agents/<name>` (an agent = a folder whose `AGENTS.md` pi loads; piano writes it once at creation and has no editor). Conversations stay in pi's session files; resume one in a terminal with `pi --resume`.

### Keep it running (launchd user agent)

`deploy/dev.piano.server.plist` has placeholders (`__NODE__`, `__REPO__`, `__HOME__`); fill them while copying:

```sh
mkdir -p ~/Library/Logs/piano ~/Library/LaunchAgents
sed -e "s|__NODE__|$(command -v node)|" -e "s|__REPO__|$PWD|" -e "s|__HOME__|$HOME|g" \
  deploy/dev.piano.server.plist > ~/Library/LaunchAgents/dev.piano.server.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.piano.server.plist
```

- Update/restart: `pnpm build && launchctl kickstart -k gui/$(id -u)/dev.piano.server`
- Uninstall: `launchctl bootout gui/$(id -u)/dev.piano.server && rm ~/Library/LaunchAgents/dev.piano.server.plist`
- `PI_CLAUDE_CODE_CONFIG_DIR` points pi-claude-code at `~/.claude` so pi uses your Claude login (without it the provider reports logged out and pi fails with "No API key found"); after changing the plist, re-run the sed + bootout/bootstrap steps.
- piano respawns (up to 3 spawns) a pi that started without a model, which happens when pi's one-time Claude Code auth check fails transiently.
- Pi host: piano starts `pi-host/host.mjs` (detached, shared per data dir) to own the running pi processes, so a turn survives a piano restart. Log: `~/.piano/pi-host.log`. Force restart: `pkill -f pi-host/host.mjs` (aborts running turns). It exits after 10 min idle.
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
