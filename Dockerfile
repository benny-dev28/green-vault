FROM node:22-bookworm-slim AS node

# Libraries are installed in their own stage, with a compiler on hand in case a ready-made
# database driver isn't available for this machine.
FROM ubuntu:24.04 AS libs
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 make g++
COPY --from=node /usr/local /usr/local
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm_config_nodedir=/usr/local npm ci --omit=dev

FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=libs /app/node_modules node_modules
COPY . .
ENV NODE_ENV=production DATA_DIR=/data
VOLUME /data
EXPOSE 3000
CMD ["node", "server/index.js"]
