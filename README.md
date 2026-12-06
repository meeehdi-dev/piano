# piano

Private single-owner UI over your own **pi**: same sessions, same config, same terminal. It is a wrapper; it adds no behaviour of its own. Plan and decisions: `PLAN.md`.

## Run (native, no Docker)

```sh
pnpm install
pnpm build
HOST=127.0.0.1 PORT=3000 node .output/server/index.mjs   # or: pnpm dev
```

- Needs pi (`~/.pi/agent/bin/pi`) and herdr (`~/.local/bin/herdr`); paths and the rest of the config are in `.env.example`.
- Data: `~/.piano/piano.sqlite` (projects only). Conversations stay in pi's session files.
- Keep it running with the launchd agent in `deploy/` (see the plan, run mode).

## Access: Tailscale only

piano binds `127.0.0.1` and has no login. Expose it on your tailnet:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:3000
tailscale serve status
tailscale serve --https=443 off   # undo
```

Needs MagicDNS and HTTPS Certificates enabled in the Tailscale admin console. Requests are checked against `PIANO_OWNER` / `PIANO_HOSTS`.
