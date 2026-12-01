# Build context: repository root (see docker/docker-compose.yml)
FROM node:20-alpine

WORKDIR /app
RUN apk add --no-cache dumb-init

COPY backend/package*.json ./
RUN npm ci --omit=dev

COPY backend/src ./src
# CSV exports are written to /app/temp
RUN mkdir -p /app/temp && chown node:node /app/temp

ENV NODE_ENV=production
ENV PORT=3001
USER node
EXPOSE 3001

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD node -e "require('http').get('http://localhost:3001/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/server.js"]
