FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY server server
COPY client client
RUN npm run build
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0
CMD ["node","server/app.js"]
