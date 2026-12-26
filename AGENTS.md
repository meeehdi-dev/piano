# piano

Private single-owner UI over the owner's own **pi** (RPC subprocess), reachable only over Tailscale. Nuxt 4 + Nuxt UI, Effect v4 on the server. Design, decisions, style rules: `PLAN.md`.

- **Principle: piano is a UI wrapper over pi.** It mimics pi's behaviour and adds none of its own (no own approvals, trust, tools, prompts, settings or auth) (deliberate exceptions: PLAN.md Decisions).
- Effect: read `node_modules/effect/AGENTS.md`. Skills: `.agents/skills/` (nuxt-ui, effect-ts, frontend-design, web-design-guidelines).
- Commands: `pnpm dev`, `pnpm typecheck`, `pnpm test`, `pnpm lint` (oxlint, oxfmt --check, knip, jscpd), `pnpm fix`. The pre-commit hook (`lefthook.yml`) runs lint, typecheck and tests. Stage complete files, and do not edit files while a commit runs. Tests live in `tests/**/*.test.ts`; no E2E.
- Runs natively on the Mac (no Docker): always run with `pnpm dev`, no build step; see `README.md`. Env vars: `.env.example`.
- Dependencies are pinned in `package.json`; don't add any without approval.
- Style: no borders, rings or dividers. Surfaces alternate `--ui-bg-base` / `--ui-bg-panel`; fields use `--ui-bg-field`, focus = `bg-elevated`. No focus outlines or rings anywhere (native feel). Config in `app/app.config.ts`, `app/assets/css/main.css`.
