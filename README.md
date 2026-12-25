# piano

A web UI for your own pi coding agent. Use it from your phone or any device on your tailnet: the sessions are the same as in terminal pi, and piano adds no behaviour of its own.

## Features

- **Chats are pi sessions.** Start a chat in piano and continue it in a terminal with `pi --resume`, or the other way round.
- **Projects are folders**, git or not. Git projects also get worktrees: fork a chat into one, see branch and diff status, close it when merged.
- **Agents are pi agent files** (`~/.pi/agent/agents/<name>.md`), each with its own working folder and instructions.
- **Settings modal** that edits pi's own config: default model, queue, retry, compaction, `AGENTS.md`, skills, prompts and agents. It also picks the model for chat titles (piano's own setting; default Automatic).
- **Markdown composer** with attachments (paste, drop, pick) and `@` mentions of agents and projects.
- **Chats can talk to each other:** the `new_chat` and `send_chat` tools let one chat start or message another; `list_targets` and `list_chats` list where to send.
- **Terminal:** one login shell per chat, in the chat's folder, over the chat. The new chat page has one for the selected folder, and the first message gives it to the new chat. Hiding it keeps it running; a piano restart ends it.
- **Claude usage** in the sidebar footer: the 5-hour and 7-day limits of your Claude plan, read through the `claude` CLI with the same login as pi. Set `PI_CLAUDE_CODE_CONFIG_DIR` (e.g. `~/.claude` as an absolute path; the launchd plist sets it).
- **Live streaming** of replies, tool calls, subagents and extension dialogs; running turns survive a piano restart.

## Requirements

- macOS
- Node 26 or newer, and pnpm
- pi installed at `~/.pi/agent/bin/pi`
- [Tailscale](https://tailscale.com) with MagicDNS and HTTPS certificates enabled
- Optional: git (worktrees)

## Quick start

```sh
pnpm install
cp .env.example .env   # set PIANO_OWNER and PIANO_HOSTS
pnpm dev
```

Then open <http://localhost:3000>. For access from other devices, see [Access over Tailscale](#access-over-tailscale).

## Configuration

`.env` is read only by `pnpm dev`. In production, set these in the process environment (shell or launchd plist). `PIANO_OWNER` and `PIANO_HOSTS` are required, except under `pnpm dev` on localhost. `~` is expanded.

| Variable | Default | Meaning |
|---|---|---|
| `PIANO_OWNER` | – | Tailscale login allowed in (`Tailscale-User-Login` header). |
| `PIANO_HOSTS` | – | Comma-separated `Host`/`Origin` allowlist. |
| `DATA_DIR` | `~/.piano` | Where piano keeps `piano.sqlite`, its own `settings.json` and agent folders. |
| `PI_BIN` | `~/.pi/agent/bin/pi` | pi launcher (absolute path; `PATH` is not searched). |
| `PIANO_CHATS_CWD` | `~/.piano/chats` | Default folder for a chat created without one. |
| `HOST` | `127.0.0.1` (`pnpm dev` only) | Bind address. Set `HOST=127.0.0.1` for the built server (loopback; `tailscale serve` proxies to it). |
| `PORT` | `3000` | Port. |

Conversations stay in pi's own session files under `~/.pi/agent/sessions`. piano's database holds only UI state: project folders, agent order, seen state and icons.

## Concepts

- **Projects:** a project is one local folder under `$HOME`, git or not. Add one from the sidebar; removing it leaves the folder alone. Chats in a project run in that folder.
- **Agents:** a pi agent file with piano's extra keys `icon`, `cwd` and `mode` (`primary` shows in the sidebar, `subagent` is only callable by the model). A primary agent's instructions are the `AGENTS.md` in its folder, which pi loads itself.
- **Settings:** the sidebar footer opens a modal that edits pi's files under `~/.pi/agent` (or `PI_CODING_AGENT_DIR`). Other keys and lines are kept, and idle pi processes restart on the next message with the new config. The Piano section is the exception: its title model goes to piano's own `settings.json` in `DATA_DIR`, because pi has no title model.

## Run as a service (launchd)

`deploy/dev.piano.server.plist` has placeholders; fill them while copying. Replace the example owner (`you@github`) and host (`your-mac.tailXXXXXX.ts.net`) in the command with your own. Run it from the repo root after `pnpm build`:

```sh
mkdir -p ~/Library/Logs/piano ~/Library/LaunchAgents
sed -e "s|__NODE__|$(command -v node)|" -e "s|__REPO__|$PWD|" -e "s|__HOME__|$HOME|g" \
  -e "s|__OWNER__|you@github|" -e "s|__HOSTS__|your-mac.tailXXXXXX.ts.net|" \
  deploy/dev.piano.server.plist > ~/Library/LaunchAgents/dev.piano.server.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.piano.server.plist
```

- Update: `pnpm build && launchctl kickstart -k gui/$(id -u)/dev.piano.server`
- Uninstall: `launchctl bootout gui/$(id -u)/dev.piano.server && rm ~/Library/LaunchAgents/dev.piano.server.plist`
- Logs: `tail -f ~/Library/Logs/piano/piano.{out,err}.log`

Internals (environment, pi host, extension): see "Operations" in [PLAN.md](PLAN.md).

## Access over Tailscale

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
- The terminal gives each allowed request a direct, interactive login shell in a chat's, project's, worktree's or agent's folder, with no approval step.
- Local processes and other macOS users can reach `127.0.0.1:3000` and forge these headers. Run piano only on a Mac you fully trust.
- Requests with `Sec-Fetch-Site: cross-site` get 403, so links to piano from other websites fail; open it from a bookmark or a typed URL.
- Never use `tailscale funnel`: it exposes piano to the internet. Keep `HOST=127.0.0.1`.

## Development

```sh
pnpm dev        # dev server
pnpm typecheck
pnpm test
pnpm build
pnpm lint       # oxlint, oxfmt --check, knip, jscpd
pnpm fix        # autofix
```

`pnpm install` enables the pre-commit hook (lefthook: `pnpm lint`, `pnpm typecheck` and `pnpm test`). Design and decisions: [PLAN.md](PLAN.md).

## Contributing

This is a personal project and does not accept contributions (pull requests). For security reports, see [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE).
