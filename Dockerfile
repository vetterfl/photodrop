# photodrop — self-hosted party photo system.
# Runtime runs the TypeScript server directly via tsx (see "start" script) and
# uses Node 25's built-in node:sqlite, so the base image must be Node >= 24.

# ---- build stage: install deps + build the three Vite SPAs ----
FROM node:25-bookworm-slim AS build
WORKDIR /app

# Copy manifests first so the npm layer caches across source changes.
# Workspace package.json files are needed for "npm ci" to resolve the workspaces.
COPY package.json package-lock.json ./
COPY web/slideshow/package.json ./web/slideshow/
COPY web/gallery/package.json ./web/gallery/
COPY web/admin/package.json ./web/admin/
RUN npm ci

COPY . .
RUN npm run build   # builds web/*/dist

# ---- runtime stage ----
FROM node:25-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV DATA_DIR=/data
WORKDIR /app

# node_modules carries the runtime deps (fastify, sharp, tsx, …). sharp's
# prebuilt libvips binary matches because both stages share this base image.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/src ./src
COPY --from=build /app/web ./web

# Photos + sqlite live here; mount a volume over it (see compose.yaml).
RUN mkdir -p /data && chown -R node:node /data
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npm", "start"]
