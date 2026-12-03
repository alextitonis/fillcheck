FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 CACHE_DIR=/tmp/fillcheck-cache
COPY package.json ./
COPY src ./src
COPY public ./public
COPY samples ./samples
COPY scripts ./scripts
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
