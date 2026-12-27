# Build from the repository root: docker build -f server/Dockerfile -t tripledger .
FROM node:22-slim AS build
WORKDIR /app
ENV EXPO_NO_TELEMETRY=1 CI=1
COPY package.json package-lock.json ./
# No install scripts: the only native package, better-sqlite3, is for the tests and would need a compiler.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run server:build && npm run export:web

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 WEB_DIR=web MIGRATIONS_DIR=migrations
COPY --from=build /app/server/dist/main.mjs ./
COPY --from=build /app/server/migrations ./migrations
COPY --from=build /app/dist ./web
USER node
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "main.mjs"]
