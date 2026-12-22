FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
ENV NODE_ENV=production
RUN npm install --global pnpm@9.12.2
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/package.json
RUN pnpm install --prod --frozen-lockfile --filter atlaspay
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
COPY packages ./packages
COPY db ./db
COPY scripts/migrate.ts scripts/seed.ts ./scripts/
USER node
CMD ["pnpm", "start:api"]
