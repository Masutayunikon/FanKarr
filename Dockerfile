# Node 24 partout, sauf arm/v7 : Node 24 n'est plus publié pour l'ARM 32 bits (fin de Node 22 : avril 2027)
ARG NODE_VERSION=24
ARG NODE_VERSION_ARMV7=22
# Fournis par BuildKit (ex. « arm » + « v7 ») ; déclarés ici pour être utilisables dans FROM
ARG TARGETARCH
ARG TARGETVARIANT

# ── Base de build ──────────────────────────────────────────────
# Sur la plateforme du builder (pas d'émulation QEMU) : le résultat est du JavaScript, identique pour
# toutes les architectures. FanKarr n'a aucune dépendance native utilisée à l'exécution.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10 --activate
COPY . /app
WORKDIR /app

# ── Dépendances prod ───────────────────────────────────────────
FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --prod --frozen-lockfile

# ── Build ──────────────────────────────────────────────────────
FROM base AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm run build

# ── Image d'exécution, choisie selon l'architecture cible ──────
FROM node:${NODE_VERSION}-slim       AS runtime-amd64
FROM node:${NODE_VERSION}-slim       AS runtime-arm64
FROM node:${NODE_VERSION}-slim       AS runtime-arm64v8
FROM node:${NODE_VERSION_ARMV7}-slim AS runtime-armv7

# ── Production ─────────────────────────────────────────────────
FROM runtime-${TARGETARCH}${TARGETVARIANT}
ARG BUILD_VERSION=dev
RUN apt-get update && apt-get install -y gosu && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=build /app/dist/server /app/dist/server
COPY --from=build /app/dist/client /app/public
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
RUN mkdir -p /config
RUN echo "$BUILD_VERSION" > /app/version.txt

EXPOSE 9898
ENV NODE_ENV=production
ENV DATA_DIR=/config
ENTRYPOINT ["/entrypoint.sh"]
