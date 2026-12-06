# Stage 1: build
FROM node:26-bookworm-slim AS build
# Node 26 no longer bundles corepack: install the pnpm pinned in packageManager
RUN npm i -g pnpm@10.33.3
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/pi-claude-code ./packages/pi-claude-code
# postinstall builds the vendored @piano/pi-claude-code
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
RUN pnpm --filter @piano/pi-claude-code deploy --legacy --prod /deploy

# Stage 2: runtime
FROM node:26-bookworm-slim
# util-linux: `script` (pty for claude login); curl: healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates util-linux \
  && rm -rf /var/lib/apt/lists/* \
  && npm i -g @anthropic-ai/claude-code@2.1.336 && npm cache clean --force
WORKDIR /app
COPY --from=build /app/.output ./.output
# Externalised from the Nitro bundle: ship the vendored package (dist + its own full prod deps, since it
# imports pi-ai/providers/all which Nitro's trace dropped) where Node resolves it from .output/server.
COPY --from=build /deploy ./.output/server/node_modules/@piano/pi-claude-code
RUN mkdir -p /app/data /home/node && chown -R node:node /app /home/node
USER node
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DATA_DIR=/app/data HOME=/home/node \
    CLAUDE_CONFIG_DIR=/app/data/claude DISABLE_AUTOUPDATER=1 NITRO_SHUTDOWN_TIMEOUT=5000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD curl -fsS http://127.0.0.1:3000/api/health
CMD ["sh", "-c", "mountpoint -q /app/data || { echo 'DATA_DIR /app/data is not a mounted volume' >&2; exit 1; }; exec node .output/server/index.mjs"]
