# Ayanfe MVP — zero-dependency Node 22 (node:sqlite). For VPS testing/prod.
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
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4173/healthz || exit 1
CMD ["node", "server.js"]
