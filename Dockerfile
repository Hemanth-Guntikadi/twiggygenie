FROM node:24-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# prisma.config.ts imports this file, and npm ci runs "prisma generate".
COPY src/lib/database-url.ts ./src/lib/database-url.ts
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
# Both steps are idempotent, so a restart or a redeploy is safe.
CMD ["sh", "-c", "npm run db:migrate && npm run db:seed && exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p ${PORT}"]
