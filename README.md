# piano

**Your pi coding agent, in the browser and on your phone.** piano is a web UI for the [pi](https://github.com/earendil-works/pi) you already run on your Mac: same sessions, same config, same tools.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/desktop-dark.webp">
    <img src="docs/screenshots/desktop-light.webp" width="75%" alt="piano in a desktop browser: agents and projects in the sidebar, a chat with pi next to it">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-dark.webp">
    <img src="docs/screenshots/phone-light.webp" width="21.6%" alt="A piano chat on a phone">
  </picture>
</p>

macOS only. Made for one person: you. There is no login, so read the [security model](#security-model) first.

## Why piano

- **Your sessions, not a copy.** Chats are pi's own session files. Start on your phone, continue in the terminal with `pi --resume`, and go back again.
- **It's still pi.** Your models, extensions, skills, prompts and `AGENTS.md` work as they do in the terminal. piano is a UI on top, with a few documented extras.
- **Private by design.** piano listens only on your Mac. Tailscale brings it to your phone, with no public URL and no piano account.
- **Restart it whenever you like.** Running turns continue while piano restarts, and the page picks them up again.
- **Chats can work together.** One chat can start another or send it a message, in any of your projects.
- **Easy to make your own.** There's no build step: run `pnpm dev`, edit the code, see the change.

## Quick start

You need:

- macOS 15 or newer (piano deletes chats with the system `trash` command)
- Node 26 or newer, and pnpm
- [pi](https://github.com/earendil-works/pi) from its official installer, at `~/.pi/agent/bin/pi`
- Optional: [Tailscale](https://tailscale.com) for your other devices, git for worktrees and branch status

> **Good to know:** once a day, piano moves pi sessions untouched for 30 days to the macOS Trash, including ones you made in the terminal. Chats in the sidebar are kept. It also cleans up old pi releases and trust entries for deleted folders. Turn it off in Settings → Piano → Clean up old sessions.
>
> This is on by default, and the first run comes about 60 seconds after piano starts. To turn it off before the first start, create `~/.piano/settings.json` with `{ "prune": false }`.

```sh
git clone https://github.com/meeehdi-dev/piano.git
cd piano
pnpm install
pnpm dev
```

Open <http://localhost:3000> and add a project folder (any folder in your home folder). On the Mac itself you don't need a `.env`.

### On your phone

1. In the Tailscale admin console, under DNS, check that MagicDNS and HTTPS Certificates are enabled.
2. Copy the example config, then set `PIANO_OWNER` (your Tailscale login, like `you@github`) and `PIANO_HOSTS` (your Mac's Tailscale name, like `your-mac.tailXXXXXX.ts.net`) in `.env`:

   ```sh
   cp .env.example .env
   ```

3. Restart `pnpm dev`.
4. Share piano on your tailnet:

   ```sh
   tailscale serve --bg --https=443 http://127.0.0.1:3000
   tailscale serve status   # shows the address
   ```

5. Open that address on your phone. Type it or use a bookmark: links from other websites are blocked.

`tailscale serve --bg` stays on across restarts. To undo it, run `tailscale serve --https=443 off`.

You can reach piano only while `pnpm dev` runs and the Mac is awake.

## Features

**Chat**

- Live replies and tool calls, with diffs for edits
- Attachments: paste, drop or pick files
- `@` mentions of agents and projects
- A message queue: write the next message while pi works, or take a queued one back
- Mermaid diagrams

**Projects and git**

- A project is a folder, with or without git
- Move a chat into its own git worktree, and close the worktree when you're done
- See branch, changed files and commits; push, pull and switch branch

**Agents**

- Agents are pi agent files (`~/.pi/agent/agents/<name>.md`), each with its own folder and instructions
- Subagent and form cards need the matching pi extension (tools named `subagent` and `questionnaire`)

**Terminal**

- One shell per chat, in the chat's folder. It keeps running when you hide it and ends when piano restarts

**Settings**

- Edit pi's config, `AGENTS.md`, skills, prompts and agents
- See your Claude plan limits in the sidebar

## Configuration

Everything is optional on the Mac itself. Set values in `.env` or in your shell; the shell wins. `HOST` works only from the shell. Restart piano after a change.

| Variable | Default | Meaning |
|---|---|---|
| `PIANO_OWNER` | – | Your Tailscale login. Needed for access from other devices. |
| `PIANO_HOSTS` | – | Host names piano answers to, separated by commas. Needed for access from other devices. |
| `DATA_DIR` | `~/.piano` | Folder for piano's own data. |
| `PI_BIN` | `~/.pi/agent/bin/pi` | The pi to run. Use a full path; `PATH` is not searched. |
| `PIANO_CHATS_CWD` | `~/.piano/chats` | Folder for chats created without one. |
| `HOST` | `127.0.0.1` | Address piano listens on. Works only from the shell, not from `.env`. Keep the default. |
| `PORT` | `3000` | Port. |
| `PI_CLAUDE_CODE_CONFIG_DIR` | – | Claude config folder, for the pi-claude-code package and the usage display. `~` is not expanded here: use `$HOME/.claude` or an absolute path. |

**Where your data lives:** conversations stay in pi's session files under `~/.pi/agent/sessions`. `~/.piano` holds piano's own data: UI state (`piano.sqlite`), its settings (`settings.json`), agent folders and worktrees.

### Concepts

- **Project:** one folder in your home folder. Its chats run there. Removing a project from piano leaves the folder alone.
- **Agent:** a pi agent file with three extra keys: `icon`, `cwd` (its folder) and `mode`. `primary` agents show in the sidebar and take their instructions from the `AGENTS.md` in their folder. `subagent` agents are only for pi to call.
- **Settings:** the settings window edits pi's own files in `~/.pi/agent`, so changes apply in the terminal too. Only the Piano section is piano's own.

## Security model

piano gives whoever can open it full control of your macOS account. Run it only on a Mac you fully trust.

- **There is no login.** From other devices, piano checks two things: the Tailscale login that `tailscale serve` adds to each request must be `PIANO_OWNER`, and the host name must be in `PIANO_HOSTS`.
- **Access means a shell.** pi runs commands without asking, the terminal is a real login shell, and the file viewer reads text files anywhere in your home folder, including `~/.ssh`.
- **Anything on the Mac can get in.** Requests to `localhost` need no login header, so any local process, including one of another macOS user, has full access.
- **Tagged devices are not checked reliably.** Tailscale sends no login for devices with a tag. Treat every tagged device that can reach piano as if it had full access.
- **Other people on your tailnet can read piano's code.** The dev server's own files (`/_nuxt/*`, which include the source files of this repo) skip the access check. Your chats and `.env` are not exposed this way, but don't keep other secrets in the repo folder.
- **Links from other websites are blocked.** Cross-site requests get a 403, so open piano from a bookmark or a typed address.
- **Never use `tailscale funnel`.** It puts piano on the public internet. Keep `HOST` at `127.0.0.1` too.

## FAQ

**Can I use the terminal and piano together?**
Yes, but take turns on the same chat: pi doesn't lock session files. If both write at once, the chat splits into branches and lines can get lost.

**Do I need Tailscale?**
Only to use piano from other devices.

**Do I need Claude?**
No, any model you set up in pi works. Only the usage display needs Claude.

**Does it run on Linux or Windows?**
No, macOS only.

**Why does it run a dev server?**
It's a personal tool, and live edits matter more here than speed.

## Development

```sh
pnpm dev         # run piano
pnpm typecheck
pnpm test
pnpm lint        # oxlint, oxfmt --check, knip, jscpd
pnpm fix         # autofix
```

`pnpm install` sets up a pre-commit hook that runs lint, typecheck and tests. Design and decisions are in [PLAN.md](PLAN.md).

## Contributing

piano is built around how one person works, so I don't take pull requests. You're very welcome to use it, fork it and make it yours. Found a security problem? See [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE).
