# MARCUS v2 web UI, served by the stack's own nginx (backend-v2/docker-compose.yml, service
# nginx; build context: frontend-v2/). Stage 1 builds dist/ (client, Ketcher, SSR pre-render,
# check-dist); stage 2 is the edge image with the build, its locations file and the header
# files that includes. nginx.conf itself stays a bind mount from backend-v2/docker/ and includes
# the locations file.

FROM node:22-alpine AS build
WORKDIR /src
COPY . .
RUN npm ci && npm run build

FROM nginxinc/nginx-unprivileged:1.31-alpine
# Security fixes released after the base image was built (zlib, musl, curl, libxml2, brotli).
# The base runs as nginx (uid 101); root only for the upgrade.
USER root
RUN apk upgrade --no-cache
USER 101
COPY --from=build /src/dist /usr/share/nginx/marcus-ui
COPY deploy/ui-locations.conf /etc/nginx/marcus/ui-locations.conf
COPY deploy/headers-app.conf /etc/nginx/marcus/headers-app.conf
COPY deploy/headers-ketcher.conf /etc/nginx/marcus/headers-ketcher.conf
