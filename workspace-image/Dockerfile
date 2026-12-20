# docker build -f workspace-image/Dockerfile .
FROM node:24.24.0-trixie-slim
COPY --from=oven/bun:1.5.0 /usr/local/bin/bun /usr/local/bin/bun
RUN apt-get update \
    && apt-get install --no-install-recommends -y bash ca-certificates curl dumb-init git jq openssh-client python3 ripgrep \
    && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub -o /etc/apt/keyrings/google-chrome.asc \
    && echo 'deb [signed-by=/etc/apt/keyrings/google-chrome.asc] https://dl.google.com/linux/chrome/deb/ stable main' > /etc/apt/sources.list.d/google-chrome.list \
    && apt-get update && apt-get install --no-install-recommends -y google-chrome-stable \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /dsh-home /core-cache /run/cloud-dsh \
    && npm install --global --no-audit --no-fund pnpm@10.34.10
WORKDIR /opt/dsh
COPY workspace-image/image/package.json ./
RUN npm install --no-audit --no-fund
COPY dsh/bun-compat/entry.mjs dsh/bun-compat/plugin.mjs dsh/bun-compat/node-pty.mjs dsh/bun-compat/undici.mjs /usr/local/lib/bun-compat/
COPY dsh/bun.patch.yml /usr/local/lib/
COPY workspace-image/package.json workspace-image/
COPY workspace-image/src/ workspace-image/src/
ENV DSH_HOME=/dsh-home MIMALLOC_PURGE_DELAY=0 PATH=/opt/dsh/node_modules/.bin:$PATH
RUN bun workspace-image/src/image.ts \
    && CLOUD_DSH_RUNTIME=/tmp bun --no-install workspace-image/src/discover.ts /tmp/graph \
    && bun --no-install workspace-image/src/compile.ts /tmp/graph /opt/dsh/stock \
    && chmod 644 stock/manifest stock/patches \
    && ln -sf /opt/dsh/stock/core node_modules/.bin/dsh \
    && rm /tmp/graph
WORKDIR /home/node
USER node
RUN test -r /opt/dsh/stock/manifest && test -r /opt/dsh/stock/patches \
    && test "$(dsh --version)" = '0.3.0-rc.4' && pnpm --version
EXPOSE 3080
ENTRYPOINT ["dumb-init", "--single-child", "--", "/usr/local/bin/dsh-start"]
