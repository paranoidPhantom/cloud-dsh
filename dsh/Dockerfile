FROM node:24.24.0-trixie-slim AS build

RUN apt-get update \
    && apt-get install --no-install-recommends --yes ca-certificates g++ git make musl-tools python3 \
    && rm -rf /var/lib/apt/lists/*

ARG DSH_COMMIT
WORKDIR /src/dsh
RUN git init \
    && git fetch --depth=1 https://github.com/deepseek-ai/deepseek-harness.git "$DSH_COMMIT" \
    && git checkout --detach FETCH_HEAD \
    && test "$(git rev-parse HEAD)" = "$DSH_COMMIT"

ENV npm_config_nodedir=/usr/local
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile

RUN pnpm run build:official --serial \
    && pnpm run release:pack --family dsh --out /tmp/packed/dsh \
    && pnpm run release:pack --family vendor --out /tmp/packed/vendor \
    && pnpm --dir native/system run build:native \
    && pnpm --dir native/system run build:ts \
    && node native/system/scripts/pack-release.mjs /tmp/packed/system --current-platform-only

WORKDIR /opt/dsh
COPY install-packed.mjs /tmp/install-packed.mjs
RUN node /tmp/install-packed.mjs /tmp/packed/*/*.tgz \
    && npm install --no-audit --no-fund \
    && test "$(node_modules/.bin/dsh --version)" = "$(node -p 'require("/src/dsh/apps/cli/package.json").version')"

FROM node:24.24.0-trixie-slim AS runtime

ARG DSH_COMMIT
LABEL org.opencontainers.image.source="https://github.com/deepseek-ai/deepseek-harness" \
      org.opencontainers.image.revision="$DSH_COMMIT"

RUN apt-get update \
    && apt-get install --no-install-recommends --yes \
        bash ca-certificates curl dumb-init git jq openssh-client python3 ripgrep socat \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /dsh-home

COPY --from=build /usr/local/lib/node_modules/pnpm /usr/local/lib/node_modules/pnpm
RUN ln -s ../lib/node_modules/pnpm/bin/pnpm.mjs /usr/local/bin/pnpm
COPY --from=build /opt/dsh/node_modules /opt/dsh/node_modules
COPY dsh-start.mjs /usr/local/lib/dsh-start.mjs

ENV DSH_HOME=/dsh-home
ENV PATH=/opt/dsh/node_modules/.bin:$PATH
WORKDIR /home/node
USER node
RUN dsh --version && pnpm --version
EXPOSE 3080 3082
ENTRYPOINT ["dumb-init", "--", "node", "/usr/local/lib/dsh-start.mjs"]

FROM runtime AS browser
USER root
RUN apt-get update \
    && apt-get install --no-install-recommends --yes chromium chromium-sandbox fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
USER node

FROM runtime AS workspace
