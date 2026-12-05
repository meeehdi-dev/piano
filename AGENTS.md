# piano

Private single-owner agent orchestrator: Nuxt 4 + Nuxt UI, Effect v4 on the server, pi-durable, better-auth (passkey only). Plan, decisions, slices, style rules: `PLAN.md`.

- Effect: read `node_modules/effect/AGENTS.md`. Skills: `.agents/skills/` (nuxt-ui, effect-ts, better-auth-*, frontend-design, web-design-guidelines).
- Commands: `pnpm dev`, `pnpm typecheck`, `pnpm test`, `pnpm build`. Tests live in `tests/**/*.test.ts`; no E2E.
- Dependencies are pinned in `package.json`; don't add any without approval.
- Style: no borders, rings or dividers. Surfaces alternate `--ui-bg-base` / `--ui-bg-panel`; fields use `--ui-bg-field`, focus = `bg-elevated`. Keep the keyboard `:focus-visible` outline. Config in `app/app.config.ts`, `app/assets/css/main.css`.
