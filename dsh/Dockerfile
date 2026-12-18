FROM node:24.24.0-trixie-slim

ARG DSH_VERSION=0.3.0-rc.2
LABEL org.opencontainers.image.source="https://github.com/deepseek-ai/deepseek-harness" \
      org.opencontainers.image.version="$DSH_VERSION"

RUN apt-get update \
    && apt-get install --no-install-recommends --yes \
        bash ca-certificates curl dumb-init git jq openssh-client python3 ripgrep socat \
    && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub -o /etc/apt/keyrings/google-chrome.asc \
    && echo 'deb [signed-by=/etc/apt/keyrings/google-chrome.asc] https://dl.google.com/linux/chrome/deb/ stable main' > /etc/apt/sources.list.d/google-chrome.list \
    && apt-get update \
    && apt-get install --no-install-recommends --yes google-chrome-stable \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /dsh-home

RUN npm install --global --no-audit --no-fund pnpm@10.34.10 \
    && npm install --prefix /opt/dsh --no-audit --no-fund "@deepseek-ai/dsh@$DSH_VERSION" \
        "@deepseek-ai/dsh-browser-use@$DSH_VERSION" \
        "@deepseek-ai/dsh-experimental-browser-use-runtime@$DSH_VERSION" \
        "@deepseek-ai/dsh-mcp-client@$DSH_VERSION" @modelcontextprotocol/client@2.2.0 \
        chrome-devtools-mcp@1.16.0 puppeteer-core@26.3.0 ws@8.23.3
COPY browser-preview/mcp.mjs /opt/dsh/browser-preview/
RUN node /opt/dsh/browser-preview/mcp.mjs --catalog
COPY browser-preview/ /opt/dsh/browser-preview/
COPY browser.patch.yml browser-runtime.mjs /opt/dsh/
COPY dsh-start.mjs workspace-page.mjs activity.patch.yml activity.mjs trace.mjs /usr/local/lib/

ENV DSH_HOME=/dsh-home
ENV PATH=/opt/dsh/node_modules/.bin:$PATH
WORKDIR /home/node
USER node
RUN test "$(dsh --version)" = "$DSH_VERSION" && pnpm --version
EXPOSE 3080 3082
ENTRYPOINT ["dumb-init", "--single-child", "--", "node", "/usr/local/lib/dsh-start.mjs"]
