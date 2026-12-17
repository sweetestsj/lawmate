FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN chown node:node /app
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci

FROM deps AS dev
COPY --chown=node:node . .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173"]

FROM dev AS sync
USER root
ENTRYPOINT ["sh", "-c", "TARGET_UID=$(stat -c '%u' /app/public/feeds); TARGET_GID=$(stat -c '%g' /app/public/feeds); if [ \"$(id -u)\" -eq 0 ]; then if [ \"$TARGET_UID\" -eq 0 ]; then TARGET_UID=1000; TARGET_GID=1000; fi; exec setpriv --reuid=\"$TARGET_UID\" --regid=\"$TARGET_GID\" --clear-groups env HOME=/tmp \"$@\"; else exec env HOME=/tmp \"$@\"; fi", "--"]
CMD ["npm", "run", "sync:feeds"]

FROM deps AS builder
ARG VITE_BASE_PATH=/lawmate/
COPY --chown=node:node . .
RUN set -eu; \
  RAW="${VITE_BASE_PATH:-/}"; \
  printf '%s' "$RAW" | grep -Eq '^[A-Za-z0-9_./-]+$' || { echo "Invalid VITE_BASE_PATH: $RAW" >&2; exit 1; }; \
  case "$RAW" in *..*) echo "Invalid VITE_BASE_PATH: $RAW" >&2; exit 1;; esac; \
  TRIMMED="$(printf '%s' "$RAW" | sed 's#^/*##; s#/*$##')"; \
  if [ -z "$TRIMMED" ]; then BASE="/"; else BASE="/${TRIMMED}/"; fi; \
  VITE_BASE_PATH="$BASE" npm run build

FROM nginxinc/nginx-unprivileged:alpine AS web
ARG VITE_BASE_PATH=/lawmate/
ENV LAWMATE_BASE_PATH=${VITE_BASE_PATH}
USER root
COPY docker/nginx.conf.template /tmp/nginx.conf.template
COPY --from=builder /app/dist /tmp/dist
RUN set -eu; \
  RAW="${VITE_BASE_PATH:-/}"; \
  printf '%s' "$RAW" | grep -Eq '^[A-Za-z0-9_./-]+$' || { echo "Invalid VITE_BASE_PATH: $RAW" >&2; exit 1; }; \
  case "$RAW" in *..*) echo "Invalid VITE_BASE_PATH: $RAW" >&2; exit 1;; esac; \
  TRIMMED="$(printf '%s' "$RAW" | sed 's#^/*##; s#/*$##')"; \
  if [ -z "$TRIMMED" ]; then \
    BASE="/"; \
    TARGET_DIR="/usr/share/nginx/html"; \
    REDIRECT_BLOCK=""; \
    FALLBACK_BLOCK=""; \
  else \
    BASE="/${TRIMMED}/"; \
    BASE_NO_SLASH="/${TRIMMED}"; \
    TARGET_DIR="/usr/share/nginx/html${BASE_NO_SLASH}"; \
    REDIRECT_BLOCK="$(printf '    location = / {\n        return 302 %s;\n    }\n\n    location = %s {\n        return 302 %s;\n    }' "$BASE" "$BASE_NO_SLASH" "$BASE")"; \
    FALLBACK_BLOCK="$(printf '    location / {\n        return 404;\n    }')"; \
  fi; \
  BASE_REGEX="$(printf '%s' "$BASE" | sed 's/[.[\*^$+?(){}|\\]/\\&/g')"; \
  rm -rf /usr/share/nginx/html/*; \
  mkdir -p "$TARGET_DIR"; \
  cp -a /tmp/dist/. "$TARGET_DIR"/; \
  rm -rf /tmp/dist; \
  chmod -R a+rX /usr/share/nginx/html; \
  printf '%s' "$BASE" > /etc/nginx/base_path; \
  chmod 644 /etc/nginx/base_path; \
  BASE="$BASE" BASE_REGEX="$BASE_REGEX" REDIRECT_BLOCK="$REDIRECT_BLOCK" FALLBACK_BLOCK="$FALLBACK_BLOCK" \
    awk '{ gsub(/__BASE_PATH__/, ENVIRON["BASE"]); gsub(/__BASE_REGEX__/, ENVIRON["BASE_REGEX"]); gsub(/__REDIRECT_BLOCK__/, ENVIRON["REDIRECT_BLOCK"]); gsub(/__FALLBACK_BLOCK__/, ENVIRON["FALLBACK_BLOCK"]); print }' \
    /tmp/nginx.conf.template > /etc/nginx/conf.d/default.conf; \
  chmod 644 /etc/nginx/conf.d/default.conf; \
  rm -f /tmp/nginx.conf.template
USER 101
RUN nginx -t
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD sh -c 'BASE="$(cat /etc/nginx/base_path 2>/dev/null || printf /lawmate/)"; wget -qO- "http://127.0.0.1:8080${BASE}" | grep -q "id=\"root\"" || exit 1'

FROM node:22-bookworm-slim AS e2e
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=deps --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
RUN npx playwright install --with-deps chromium \
  && chmod -R a+rX /ms-playwright \
  && chown node:node /app
COPY --chown=node:node . .
USER node
CMD ["npm", "run", "test:e2e"]
