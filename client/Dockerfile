FROM node:22-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
ARG VITE_RPG_AUTHORING_PORT=""
ARG VITE_RPG_HALL_ENABLED=""
ARG VITE_RPG_HALL_PORT=""
ARG VITE_RPG_HALL_OFFLINE=""
ARG VITE_RPG_HALL_NATIVE_CHAT=""
RUN npm run build

FROM node:22-alpine

WORKDIR /app

COPY --from=build /app/dist ./dist
COPY server-headers.mjs .
COPY server-meta-planner-proxy.mjs .
COPY server.mjs .

EXPOSE 80

CMD ["node", "server.mjs"]
