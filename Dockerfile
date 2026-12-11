FROM node:24-alpine
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY mcp.js server.js ./
COPY engine ./engine
COPY web ./web
ENV HOST=0.0.0.0
USER node
EXPOSE 8000
CMD ["node", "server.js"]
