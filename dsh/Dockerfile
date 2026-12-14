FROM node:24.24.0-trixie-slim AS runtime

ARG DSH_VERSION=0.3.0-rc.2
LABEL org.opencontainers.image.source="https://github.com/deepseek-ai/deepseek-harness" \
      org.opencontainers.image.version="$DSH_VERSION"

RUN apt-get update \
    && apt-get install --no-install-recommends --yes \
        bash ca-certificates curl dumb-init git jq openssh-client python3 ripgrep socat \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /dsh-home

RUN npm install --global --no-audit --no-fund pnpm@11.28.5 \
    && npm install --prefix /opt/dsh --no-audit --no-fund "@deepseek-ai/dsh@$DSH_VERSION"
COPY dsh-start.mjs /usr/local/lib/dsh-start.mjs

ENV DSH_HOME=/dsh-home
ENV PATH=/opt/dsh/node_modules/.bin:$PATH
WORKDIR /home/node
USER node
RUN test "$(dsh --version)" = "$DSH_VERSION" && pnpm --version
EXPOSE 3080 3082
ENTRYPOINT ["dumb-init", "--", "node", "/usr/local/lib/dsh-start.mjs"]

FROM runtime AS browser
USER root
RUN apt-get update \
    && apt-get install --no-install-recommends --yes chromium chromium-sandbox fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
USER node

FROM runtime AS workspace
