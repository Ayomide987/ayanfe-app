# Ayanfe MVP — zero-dependency Node 22 (node:sqlite). For VPS testing/prod.
# node:sqlite is still experimental in 22.x: pin a digest in production
# (docker pull node:22-alpine, record the digest, FROM node:22-alpine@sha256:…)
# and rebuild deliberately, not on every base-image drift.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DATA_DIR=/data
COPY package.json server.js seed.js ./
COPY lib ./lib
COPY public ./public
COPY legal ./legal
COPY data-geo ./data-geo
COPY scripts ./scripts
RUN mkdir -p /data && chown -R node:node /app /data
USER node
VOLUME ["/data"]
EXPOSE 4173
STOPSIGNAL SIGTERM
# Healthcheck must follow $PORT: a hard-coded 4173 marked the container
# unhealthy forever when run with -e PORT=<other>.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-4173}/healthz"' || exit 1
CMD ["node", "server.js"]
