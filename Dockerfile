FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
RUN --mount=type=secret,id=ca if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; npm ci --no-audit --fetch-retries=1
COPY . .
RUN npm run check && CONTAINER_BUILD=1 npm run build && cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/data
COPY --chown=node:node --from=build /app/.next/standalone ./
ENV HOSTNAME=0.0.0.0 PORT=3000
USER node
CMD ["node","server.js"]
