# For hosts that run containers (Fly.io, Railway, Cloud Run, …).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
COPY scripts ./scripts
EXPOSE 3000
USER node
CMD ["node", "server/index.js"]
