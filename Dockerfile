FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Development: source is bind-mounted by docker-compose, `next dev` hot-reloads on save.
FROM node:20-alpine AS dev
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    PORT=3005 \
    HOSTNAME=0.0.0.0 \
    WATCHPACK_POLLING=true
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
RUN mkdir -p .next && chown node:node /app /app/.next
USER node
EXPOSE 3005
CMD ["node_modules/.bin/next", "dev", "-p", "3005", "-H", "0.0.0.0"]

FROM node:20-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Production: standalone server (docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build)
FROM node:20-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3005 \
    HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
USER app
EXPOSE 3005
CMD ["node", "server.js"]
