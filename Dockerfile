# Image for running Octo-Arms as a Cloudflare Container (see cloudflare/README.md).
# Build context is this repo's root (so it can see server.js, lib/, arms/, scripts/).
FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-fund --no-audit || true
COPY . .
# Host/port are overridden per tenant by the Durable Object at container start
# (see cloudflare/src/worker.js), these are just safe defaults for a manual run.
ENV OCTO_ARMS_HOST=0.0.0.0
ENV OCTO_ARMS_PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
