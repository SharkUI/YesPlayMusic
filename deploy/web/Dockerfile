FROM node:26-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.cjs artwork.cjs shared-session.cjs routes.json ./
COPY web ./web
RUN chmod -R a+rX /app/web
USER node
CMD ["node","server.cjs"]
