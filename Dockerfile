FROM node:24-bookworm-slim AS base
ENV NUXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN npm install -g pnpm@10.28.2
COPY package.json pnpm-lock.yaml .npmrc ./
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
FROM base
RUN pnpm install --prod --frozen-lockfile && mkdir -p data/published backups && chown -R node:node data backups
COPY --from=build /app/.output ./.output
COPY --from=build /app/.reader ./.reader
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY themes ./themes
COPY migrations ./migrations
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
USER node
CMD ["node", ".output/server/index.mjs"]
