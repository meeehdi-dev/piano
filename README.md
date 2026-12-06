# piano

Private single-owner UI over your own **pi**: same sessions, same config, same terminal. It is a wrapper; it adds no behaviour of its own. Plan and decisions: `PLAN.md`.

## Run (native, no Docker)

```sh
pnpm install && pnpm build
HOST=127.0.0.1 PORT=3000 node .output/server/index.mjs   # foreground; or: pnpm dev
```

- Needs pi (`~/.pi/agent/bin/pi`) and herdr (`~/.local/bin/herdr`); paths and the rest of the config are in `.env.example`.
- Data: `~/.piano/piano.sqlite` (projects only). Conversations stay in pi's session files.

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
- Logs: `tail -f ~/Library/Logs/piano/piano.{out,err}.log`
- Run `sed` from the repo root. The agent's `PATH` is `~/.local/bin:~/.pi/agent/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`; if `node` lives elsewhere (mise), its directory comes from the absolute `__NODE__` path only for the program itself, so add its bin dir to `PATH` in the installed plist if pi needs it.

## Access: Tailscale only

piano binds `127.0.0.1` and has no login. Expose it on your tailnet:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:3000
tailscale serve status
tailscale serve --https=443 off   # undo
```

Before the first `serve`, check in the Tailscale admin console (DNS) that MagicDNS and HTTPS Certificates are enabled. `serve --bg` persists across restarts. Requests are checked against `PIANO_OWNER` / `PIANO_HOSTS`.
