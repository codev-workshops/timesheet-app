FROM node:24-bookworm-slim
WORKDIR /app
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/src ./src
COPY docker/overrides/server.js ./src/server.js
COPY e2e/live-backend.cjs e2e/live-fixture.cjs ./e2e/
USER node
