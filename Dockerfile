# syntax=docker/dockerfile:1
# The base images are pinned by version and digest: Dependabot proposes newer ones
# as pull requests, so CI builds and starts each before it ships with a release.
# The version is spelled out because Docker Hub moves a tag like 26-alpine every few
# days, which always made it too new for Dependabot's week of waiting. The Node
# security workflow checks it against Node's security releases.

# ---- build ------------------------------------------------------------------
# Runs on the build machine's own platform: everything it produces is plain
# JavaScript, so a multi-arch build doesn't need to emulate this stage.
FROM --platform=$BUILDPLATFORM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci

COPY . .
RUN npm run build

# Runtime dependencies of the server only (pure JS, no native modules).
RUN mkdir /prod && cp package.json package-lock.json /prod/ \
  && mkdir -p /prod/shared /prod/server /prod/web \
  && cp shared/package.json /prod/shared/ && cp server/package.json /prod/server/ && cp web/package.json /prod/web/ \
  && cd /prod && npm ci --omit=dev --workspace=server --ignore-scripts

# ---- runtime ----------------------------------------------------------------
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
RUN apk add --no-cache su-exec tzdata

ENV NODE_ENV=production \
    PORT=7979 \
    CONFIG_DIR=/config \
    PUID=1000 \
    PGID=1000

WORKDIR /app
COPY --from=build /prod/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/web/dist ./web/dist
# Curatorr's licence. The web app's libraries are in web/dist/licenses.md, the server's in node_modules.
COPY LICENSE ./
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /config

VOLUME /config
EXPOSE 7979
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
# Source maps make the stack traces in people's logs point at server/src rather than the bundle.
CMD ["node", "--enable-source-maps", "--disable-warning=ExperimentalWarning", "server/dist/index.js"]
