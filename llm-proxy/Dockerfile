FROM oven/bun:1.4.4
WORKDIR /app
COPY shared/identity.ts shared/token.ts ./shared/
COPY llm-proxy/package.json ./llm-proxy/
COPY llm-proxy/src ./llm-proxy/src/
EXPOSE 8080
CMD ["bun", "llm-proxy/src/index.ts"]
