# Not tested by the author (no Docker engine was running when this was written).
FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev
# The database lives in /data: mount a volume there so it survives restarts.
RUN mkdir /data && chown node:node /data
ENV DB_PATH=/data/assistant.db
VOLUME ["/data"]
USER node
CMD ["node", "dist/index.js"]
