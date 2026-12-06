# S4 spike: Claude Code login + vendored pi-claude-code (part 1)

Env: `node:24-bookworm-slim` container, `@anthropic-ai/claude-code@2.1.336` (same as host), temp `CLAUDE_CONFIG_DIR`, no `ANTHROPIC_API_KEY`, `util-linux` (`script`). No real account was used.

## Findings: `claude setup-token`

| Case | Result |
|---|---|
| (a) piped stdin, no TTY | Prints **nothing** (1 byte `\n`) and waits until killed. The Ink UI needs a TTY. Unusable. |
| (b) `script -qfc 'claude setup-token' /dev/null`, `COLUMNS=500` | Works. Prints the banner, then `Browser didn't open? Use the URL below to sign in (c to copy)`, then the URL, then `Paste code here if prompted` with a boxed input. |
| URL | `https://claude.ai/oauth/authorize?<43-char opaque id>`: a **short link** (about 78 chars, no state/challenge visible), wrapped in an OSC‑8 hyperlink: `ESC]8;id=..;URL BEL URL ESC]8;; BEL`. It was not wrapped at COLUMNS=500. The short link returns 403 to non-browser clients (bot check), so I could not read its redirect. |
| Callback | The 2.1.336 binary hard-codes `MANUAL_REDIRECT_URL = https://platform.claude.com/oauth/code/callback` (plus `/oauth/code/success`). `localhost:<port>/callback` exists only for the browser-opens flow. The prompt reads the pasted code, so the flow is the code-display flow. **Not confirmed on the wire** (the short link was unreadable). The real login will confirm it. |
| Code prompt | Reads the pty stdin. `FAKECODE#FAKESTATE\r` was accepted as input. The code shown by the page is `code#state`; send it as is. |
| Fake code | Shows `Finishing sign-in…`, then `OAuth error: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.` and `Press Enter to retry`. The process **stays alive**. Enter prints a new URL (a fresh short link). Our flow must treat this error text as `error`, kill the process, and not retry. |
| Env | `ANTHROPIC_API_KEY` must stay unset (the plan strips it). No Keychain access in Linux. |

`claude auth status` (JSON by default; `--text` also exists):
- With `CLAUDE_CODE_OAUTH_TOKEN=<fake>`: exit 0, `{"loggedIn":true,"authMethod":"oauth_token","apiProvider":"firstParty",...,"configDirectory":...}`. This is local only: it does **not** validate the token. `--text` prints `Auth token: CLAUDE_CODE_OAUTH_TOKEN`.
- Without a token: exit 1, `{"loggedIn":false,"authMethod":"none",...}`.
- So `status` is only a presence check. Real validity is found on the first turn (or via `fetchModels`).

`claude setup-token --help`: no options except `-h`. `claude auth` has `login|logout|status`.

## node-pty?

**No.** `script -qfc` (util-linux) gives a working pty. The Docker image needs `util-linux` (installed explicitly; not checked whether the base image already has it). Note that macOS `script` has different flags, but the server only runs in Linux. If dev on macOS is wanted, use `script -q /dev/null claude setup-token`.

## Recommended spawn recipe

```ts
const dir = await mkdtemp(join(tmpdir(), "piano-claude-"));
const env = { ...clean, CLAUDE_CONFIG_DIR: dir, COLUMNS: "500", LINES: "50", TERM: "xterm-256color",
  DISABLE_AUTOUPDATER: "1" };            // clean = process.env minus ANTHROPIC_API_KEY / CLAUDE_CODE_OAUTH_TOKEN
const child = spawn("script", ["-qfc", "claude setup-token", "/dev/null"],
  { env, detached: true, stdio: ["pipe", "pipe", "pipe"] });   // detached => own process group
// cancel / timeout (10 min) / shutdown: process.kill(-child.pid, "SIGKILL"); rm(dir, {recursive:true,force:true})
```

- **Detect URL**: accumulate stdout, strip ANSI/OSC (below), match `/https:\/\/claude\.ai\/oauth\/authorize\?\S+/`. Take the first match. (If the URL were ever wrapped at a narrow width, strip `\r?\n` + cursor codes in the URL before matching; at COLUMNS=500 it is a single line.) Pre-strip the match target: read the OSC‑8 payload `ESC]8;[^;]*;(URL)BEL` first, since it is the cleanest source.
- State goes `awaiting_code` once the URL is seen and `Paste code here` appears.
- **Send code**: write `code.trim()`, wait ~300ms, then write `"\r"` separately (CR, not LF). One combined write is treated by Ink as a paste: the trailing CR is swallowed, Enter is never pressed and the CLI hangs with the code in the input box (verified in the container). `finish` also has its own 60s timeout (`timeout` error + teardown). Validate the format first: `/^[A-Za-z0-9_-]+#[A-Za-z0-9_-]+$/`.
- **Parse token**: strip ANSI, remove `\r` and all whitespace *inside the candidate*, then match `/sk-ant-oat01-[A-Za-z0-9_-]+/`. Tokens are long (100+ chars) and a narrow terminal would wrap them, so: take the text after `sk-ant-oat01-`, join the following lines while they match `^[A-Za-z0-9_-]+$` (stop at the first blank or prose line). With COLUMNS=500 wrapping should not occur, but implement the join anyway and unit-test it.
- **Errors**: `/wasn't accepted|OAuth error|expired|invalid/i` → `error` (code expired); `/subscription|Pro or Max|plan/i` → no plan. Always kill on the first error. Never log the output.
- **ANSI strip**: `/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<=>]*[ -\/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[78=>]|[\x00-\x08\x0b-\x1f]/g`. Note that Ink paints words with cursor-column moves (`ESC[9G`) instead of spaces. Stripping makes `Welcomeo Claude…`-style joined words; match on URLs and tokens only, not prose. For error text, replace `ESC[<n>G` with a space before stripping.

## Sample output for the parser test (real, sanitized, 2.1.336, pty, COLUMNS=500)

Control chars are written as `\e`/`\a`/`\r`; the id is replaced by `<ID>`.

```
\e7\e[r\e8\e[?25h\e[?25l\e[?2004h\e[?2031h\e[?1004hWelcome\e[9Gto\e[12GClaude\e[19GCode\e[24Gv2.1.336\r\r
\r\r
\e[2GThis\e[7Gwill\e[12Gguide\e[18Gyou\e[22Gthrough\e[30Glong-lived\e[41G(1-year)\e[50Gauth\e[55Gtoken\e[61Gsetup\e[67Gfor\e[71Gyour\r\r
\e[2GClaude\e[9Gaccount.\e[18GClaude\e[25Gsubscription\e[38Grequired.\r\r
\r\r
\e]11;?\a\e[c\e[>0q\e[?u\e]7501;?\a\e[c\e[2GBrowser\e[10Gdidn't\e[17Gopen?\e[23GUse\e[27Gthe\e[31GURL\e[35Gbelow\e[41Gto\e[44Gsign\e[49Gin\e[52G(c\e[55Gto\e[58Gcopy)\r\r
\r\r
\e]8;id=1kkdg1q;https://claude.ai/oauth/authorize?<ID>\ahttps://claude.ai/oauth/authorize?<ID>\e]8;;\a\r\r
\r\r
\e[2GPaste\e[8Gcode\e[13Ghere\e[18Gif\e[21Gprompted\r\r
\e[2G╭──…(box)…╮\r\r
\e[2G│\e[4G\e[7m \e[80G\e[27m│\r\r
\e[2G╰──…(box)…╯\r\r
…\e[1A✶ Finishing sign-i\e[21G…\e[23G\e[K…
\e[4GOAuth error: That code\e[27Gwasn't\e[34Gaccepted.\e[44GIt\e[47Gmay\e[51Gbe\e[54Gincomplete,\e[66Gexpired,\r\r
\e[4Galready\e[12Gused,\e[18Gor\e[21Gfrom\e[26Gan\e[29Gearlier\e[37Gsign-in\e[45Gattempt.\e[54GSign\e[59Gin\e[62Gagain\e[68Gto\e[71Gget\e[75Ga\e[77Gnew\r\r
\e[4Gcode.\r\r
\r\r
\e[2GPress\e[8GEnter\e[14Gto\e[17Gretry\r\r
```

**The success screen (token print) was not captured**: it needs a real login. For the token parser test, use a synthetic fixture: `Your OAuth token (valid for 1 year):\r\n\r\nsk-ant-oat01-<100+ chars>\r\n\r\nStore this token securely…`, plus wrapped variants (split mid-token with `\r\n`, interleaved `\e[..G`). Replace it with a recorded real one (sanitized) after the manual step.

## Vendored package: `packages/pi-claude-code` (d5b5e04, MIT, LICENSE kept, `.git` removed)

Copied: `src/`, `tests/`, `README.md`, `ARCHITECTURE.md`, `LICENSE`, plus `VENDORED`. Removed the upstream `package-lock.json`.

- **Exports** (upstream `src/index.ts` is a pi *extension* entry importing `@earendil-works/pi-coding-agent`; we don't have that package). Our package exports `createClaudeCodeProvider` and `claudeCodeEnv` (from `provider`), and `streamClaudeCode` via `./stream`. `CLAUDE_CODE_MODELS`, `PROVIDER_ID`, `API_ID` come from `model-catalog` (not exposed in `exports`; add `"./model-catalog"` if S4-integrate needs them. `provider` already re-exports `API_ID`, `PROVIDER_ID`). `src/index.ts` is excluded from tsc and the build.
- **Spawn**: `child_process.spawn(claudeCommand, args, …)` per conversation worker, stream-json over stdio, with a local `TurnRelay` HTTP server that sets `ANTHROPIC_BASE_URL` to itself and forwards to `api.anthropic.com`.
- **Env**: `claudeEnvironment()` copies the env and **drops `ANTHROPIC_API_KEY`** (case-insensitive on Windows). `PI_CLAUDE_CODE_CONFIG_DIR` → `CLAUDE_CONFIG_DIR`. Everything else passes through, so **`CLAUDE_CODE_OAUTH_TOKEN` passes through** (from `process.env` or the `input.env` from the provider's `resolve`). Provider-scoped env read via pi auth ctx: `PI_CLAUDE_CODE_COMMAND`, `PI_CLAUDE_CODE_CONFIG_DIR`, `CLAUDE_CONFIG_DIR`. It throws on `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK|VERTEX|FOUNDRY`. It forces `DISABLE_AUTOUPDATER=1`, `DISABLE_TELEMETRY`, etc. **Gotcha**: the token must reach the child through `process.env` or provider env. For multi-token safety, pass it per call via `options.env`, not by mutating `process.env`.
- **Provider auth `check`** runs `claude auth status` (a presence check only, see above), so it reports "configured" with any token string.
- **inert-mcp.mjs**: resolved via `new URL("./inert-mcp.mjs", import.meta.url)`, so it must sit next to the compiled `claude-cli.js`. The `build` script copies it into `dist/` (verified: tsc output has the same relative reference).
- **Imports**: `@earendil-works/pi-ai` (`createProvider`, `/providers/all`: `getBuiltinModels`) is the only runtime dependency. Root has `pi-ai@1.8.0` (upstream dev range `^1.5.0`). `@earendil-works/pi-coding-agent` is only used by `index.ts` (excluded).
- **Build verified** in a temp copy (symlinked root `pi-ai` and `@types/node@26.6.11`, root `tsc` 6.0.3): `tsc -p tsconfig.build.json` passes with no errors and emits `dist/*.js|d.ts` (uses `rewriteRelativeImportExtensions` to turn `./x.ts` into `./x.js`). Not installed in the repo.
- Upstream `tests/` were copied but **not run** (they need `node --experimental-transform-types`, and `extension-loading.test.ts` imports `pi-coding-agent`). The root vitest config would pick up `tests/**` only at root, so they are inert; delete `extension-loading.test.ts` if it breaks anything.

### Root changes needed (orchestrator)

1. `package.json` dependencies: `"@piano/pi-claude-code": "workspace:*"`.
2. `pnpm install` (workspace `packages/*` already declared in `pnpm-workspace.yaml`). This links the package; its devDeps resolve `@types/node@26.6.11` (already in the store) and `typescript`.
3. Build before use: `pnpm --filter @piano/pi-claude-code build` (or add a root `prebuild`/`postinstall` script), since `main` points to `dist/`. Alternatively, for dev only, point `exports` at `src/*.ts` (needs `allowImportingTsExtensions` handling in Nitro).
4. Dockerfile (S8): `npm i -g @anthropic-ai/claude-code@2.1.336`, `apt-get install util-linux`, `DISABLE_AUTOUPDATER=1`, and build the package.
5. Do NOT add `@earendil-works/pi-coding-agent`.

## Remaining manual step (owner's real login)

In a container (never on macOS): run the recipe with a real Pro/Max account → open the URL on the phone → approve → copy the `code#state` shown on the `platform.claude.com/oauth/code/callback` page → feed it → confirm that (1) the redirect is the code-display page (not localhost), (2) the success screen prints `sk-ant-oat01-…` and its exact format (record it as the real parser fixture), (3) `CLAUDE_CODE_OAUTH_TOKEN=<token>` + `createClaudeCodeProvider` completes a real turn and lists models (`fetchModels` vs the static list). If (1) fails, paste-a-token becomes primary (per PLAN S4 (c)).

## Update: `claude auth login --claudeai` is primary (claude 2.1.336, Linux container)

- **Why**: `setup-token` printed a ~100+ char token inside an Ink box under an 80-col pty. Under `script`, `COLUMNS` does **not** set the pty size (box was 79 wide); only `stty cols 500 rows 50;` before the command does. The token was most likely wrapped/cut, giving "Claude rejected the token" for a real Max account.
- **`auth login --claudeai`** prints plain text, no Ink box: `Opening browser to sign in…`, `If the browser didn't open, visit:`, the `https://claude.ai/oauth/authorize?…` URL (OSC-8 wrapped), `Paste code here if prompted > `.
- **Recipe**: `script -qefc 'stty cols 500 rows 50; exec claude auth login --claudeai' /dev/null` (`-e` returns the child's exit code). Feed `code#state`, wait ~300ms, then `\r` (same split write).
- **Wrong code** (verified in a container, fake code): prints `Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, …` and exits 1 → `code_rejected` (existing `wasn't accepted` pattern matches).
- **Success** = exit 0, then `claude auth status` (JSON `{loggedIn, authMethod, subscriptionType}`) with the same `CLAUDE_CONFIG_DIR`; no `subscriptionType` → `no_plan`. The success output was not captured (needs a real login).
- **Storage**: login into a staging dir, then swap it into `DATA_DIR/claude` (rename old to backup, rename new in, delete backup; restore on failure). Requests use `CLAUDE_CONFIG_DIR` (vendored `claudeEnvironment` also maps `PI_CLAUDE_CODE_CONFIG_DIR`); the CLI refreshes its own credentials. `claude-code` access with no stored secret = login mode; plan kept in `model_access.plan`.
- **Fallback**: paste a `setup-token` token (token mode, `CLAUDE_CODE_OAUTH_TOKEN`).
