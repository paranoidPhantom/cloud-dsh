FROM oven/bun:1.4.4
WORKDIR /app
COPY shared/identity.ts shared/token.ts ./shared/
COPY controller/package.json ./controller/
COPY controller/src ./controller/src
COPY controller/templates ./controller/templates
EXPOSE 8080
CMD ["bun", "controller/src/main.ts"]
