# Diagram Studio website (hosted mode). Used by Railway; works on any Docker host.
FROM node:22-slim

# Python runs the diagram-design skill's validators and import extractors (stdlib only).
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
# Production dependencies only: Electron and the desktop packaging tools are not needed on the server.
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./
COPY lib ./lib
COPY public ./public
COPY skills ./skills

# Hosted mode: visitors bring their own API keys; local-only providers (Claude Code, Ollama, custom URLs) are off.
ENV NODE_ENV=production DS_MODE=hosted HOST=0.0.0.0 PORT=8080
EXPOSE 8080
USER node
CMD ["node", "server.js"]
