FROM node:20-alpine AS base

RUN apk add --no-cache git libc6-compat

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Prisma: generate client + create an empty database with the full schema
ENV DATABASE_URL="file:/app/template.db"
RUN npx prisma generate
RUN npx prisma db push
RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

# Custom server wrapper (HTTP proxy)
COPY --from=builder /app/docker-server.mjs ./docker-server.mjs

# Template database with schema (copied to data volume on first run)
COPY --from=builder /app/template.db ./template.db

# Entrypoint initialises the database then starts the server
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

# Data directory for SQLite database (mount as volume for persistence)
RUN mkdir -p /app/data && chown nextjs:nodejs /app/data

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV DATABASE_URL="file:/app/data/grepy.db"
ENV GREPY_REPOS_DIR="/app/data/repos"

ENTRYPOINT ["./docker-entrypoint.sh"]
