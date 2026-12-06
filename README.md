# piano

Private single-owner agent orchestrator. Plan and decisions: `PLAN.md`.

## Deploy (Coolify)

- Build pack: **Dockerfile** (repo root). Port **3000**.
- Persistent volume → **/app/data** (required: the container exits if it is not a mount).
- Healthcheck: host `127.0.0.1`, path `/api/health`.
- Memory limit: ~1.5 GB.
- Runtime secrets (Environment): `BETTER_AUTH_SECRET` (`openssl rand -base64 32`), `BETTER_AUTH_URL` (public https origin), `CREDENTIALS_KEY` (`openssl rand -base64 32`). Optional: `SETUP_TOKEN`.
- Domain: a Cloudflare-proxied subdomain; `BETTER_AUTH_URL` must match it (passkey RP).
- First boot without an owner prints `piano setup code: …` in the container logs; use it on the setup page.
- Recovery: set `SETUP_TOKEN`, redeploy, use it as the setup code, then remove it.
- Back up `CREDENTIALS_KEY` off-server: losing it makes stored tokens unreadable.
- Stop sends SIGTERM; Nitro runs the close hook (harness close, lease release). Nitro waits up to 5s for connections to drain, then up to 5s for close hooks (the image sets `NITRO_SHUTDOWN_TIMEOUT=5000`); keep Coolify/Docker's stop timeout ≥ 15s.
