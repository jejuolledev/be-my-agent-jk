FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY mcp.js server.js ./
COPY engine ./engine
COPY web ./web
ENV HOST=0.0.0.0
USER node
EXPOSE 8000
CMD ["node", "server.js"]
