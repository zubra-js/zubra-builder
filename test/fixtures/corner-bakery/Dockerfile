FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3000
ENV BAKERY_DATABASE_PATH=/data/bakery.db
EXPOSE 3000
# The app answers /healthz with "ok" once the database is open.
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:3000/healthz').then(r => process.exit(r.ok ? 0 : 1))"
CMD ["sh", "-c", "node bin/migrate.ts && node bin/serve.ts"]
