# The web app and the Express API
FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci --include=dev
COPY web ./
RUN npm run build

FROM node:22-slim
WORKDIR /app/server
ENV NODE_ENV=production HOST=0.0.0.0
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server ./
COPY data /app/data
COPY --from=web /app/web/dist /app/web/dist
USER node
EXPOSE 4000
CMD ["npx", "tsx", "src/index.ts"]
