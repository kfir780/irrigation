# syntax=docker/dockerfile:1
# The backend image for the Raspberry Pi (DESIGN.md §11, §13). It also serves the built web app.
#
# Build for the Pi:  docker buildx build --platform linux/arm64 -t irrigation-backend .
#
# Everything is installed and built on the build machine's own platform. better-sqlite3 ships
# its prebuilt binaries for every platform inside its npm package (linux-arm64 included), and
# the other runtime packages are plain JavaScript, so the files are the same for the Pi. The
# last stage only copies files and runs no command, so building for ARM64 needs no emulation.

# Node 24 on Debian (glibc). To update: docker buildx imagetools inspect node:24-trixie-slim
ARG NODE_IMAGE=node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Dependencies first, so this layer is reused while only the sources change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contract/package.json packages/contract/
COPY apps/backend/package.json apps/backend/
COPY apps/simulator/package.json apps/simulator/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile

COPY . .
# The backend (with the contract it needs) and the web app.
RUN pnpm --filter @irrigation/backend... --filter @irrigation/web build
# The backend with its production dependencies only, in one folder.
RUN pnpm --filter @irrigation/backend deploy --prod /out/backend \
  && mkdir /out/data

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
  PORT=8080 \
  DB_PATH=/data/irrigation.db \
  WEB_DIST_DIR=/app/web
WORKDIR /app/backend
# Owned by root, so the running backend cannot change its own code.
COPY --from=build /out/backend /app/backend
COPY --from=build /repo/apps/web/dist /app/web
# The only folder the backend writes to; the Pi mounts a named volume here.
COPY --from=build --chown=node:node /out/data /data
USER node
EXPOSE 8080
# The slim image has no curl: Node's own fetch. Healthy while the backend answers (DESIGN.md §5).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/index.js"]
