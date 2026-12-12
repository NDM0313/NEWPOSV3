# Stage 1: Build web
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* pnpm-lock.yaml* yarn.lock* ./
RUN if [ -f package-lock.json ]; then npm ci; elif [ -f pnpm-lock.yaml ]; then corepack enable pnpm && pnpm install --frozen-lockfile; else npm install; fi

COPY . .
# Build args with defaults so Docker build succeeds even when .env.production not loaded (production should pass real values)
ARG VITE_SUPABASE_URL=https://placeholder.supabase.co
ARG VITE_SUPABASE_ANON_KEY=placeholder-key
ARG VITE_DISABLE_REALTIME=true
ARG VITE_BUILD_COMMIT=dev
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_DISABLE_REALTIME=$VITE_DISABLE_REALTIME
ENV VITE_BUILD_COMMIT=$VITE_BUILD_COMMIT
# The VPS web Vite build dies around chunk render with
# "Canceled: context canceled" (exit 255) while it is the only build running.
# Sourcemaps and compressed-size reporting are the heavy part; skip them here.
# Keep the heap under what a small VPS can spare once Supabase is already up.
ENV DOCKER_BUILD=1
ENV NODE_OPTIONS=--max-old-space-size=2048
RUN npm run build

# Stage 2: Build mobile PWA
FROM node:20-alpine AS mobile-builder
WORKDIR /app
COPY erp-mobile-app/package.json erp-mobile-app/package-lock.json* ./
RUN npm ci
# CACHEBUST forces fresh copy on every deploy (no stale mobile build)
ARG CACHEBUST=
COPY erp-mobile-app/ .
# Shared stock-count pure helpers. Mobile vite may resolve `@/app/lib/*` via the
# `@` → ./src alias (→ /app/src/app/lib) or via ../src/app/lib — ship both.
RUN mkdir -p /app/src/app/lib /app/src/app/utils /src/app/lib /src/app/utils
COPY src/app/lib/stockCountDisplay.ts \
     src/app/lib/stockCountGrouping.ts \
     src/app/lib/stockCountPreviewStore.ts \
     src/app/lib/stockCountRowPresentation.ts \
     src/app/lib/stockCountVarianceWarning.ts \
     src/app/lib/stockCountMath.ts \
     src/app/lib/stockCountDrift.ts \
     src/app/lib/stockLedgerSummary.ts \
     /app/src/app/lib/
COPY src/app/utils/variationFieldMap.ts \
     src/app/utils/imageCompression.ts \
     /app/src/app/utils/
RUN cp -a /app/src/app/lib/. /src/app/lib/ && cp -a /app/src/app/utils/. /src/app/utils/
ARG VITE_SUPABASE_URL_MOBILE=https://supabase.dincouture.pk
ARG VITE_SUPABASE_ANON_KEY=placeholder-key
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL_MOBILE
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
# Never bake Capacitor APK mode into /m/ PWA (inlineDynamicImports → multi‑MB single JS breaks Safari).
ENV VITE_TARGET=
# imageCompression.ts has no imports. Ship it on both alias targets:
# `@` → /app/src/app/utils (the path the failed deploy tried) and
# `@/app/utils/` → /src/app/utils (copied above).
# Do not start this Vite build until the web stage has written dist.
# BuildKit otherwise runs both production builds at once; on the VPS that
# canceled the web stage with "Canceled: context canceled" (exit 255)
# after the mobile stage had already finished.
COPY --from=builder /app/dist/index.html /tmp/web-dist-index.html
ENV NODE_OPTIONS=--max-old-space-size=2048
RUN npm run build:mobile:pwa

# Stage 3: Serve
FROM nginx:alpine
RUN apk add --no-cache wget
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
COPY --from=mobile-builder /app/dist /usr/share/nginx/html/m
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
