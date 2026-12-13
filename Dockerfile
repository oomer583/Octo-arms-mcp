FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node arms/ ./arms/
COPY --chown=node:node lib/ ./lib/
COPY --chown=node:node knowledge/ ./knowledge/
RUN mkdir -p /app/data /app/docs && chown node:node /app/data /app/docs
USER node
ENV OCTO_ARMS_HOST=0.0.0.0
ENV OCTO_ARMS_PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
