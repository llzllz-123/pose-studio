# Stage 1: 构建前端静态资源（web/dist）
FROM node:22-slim AS web-builder
WORKDIR /app/web

COPY web/package.json web/package-lock.json ./
RUN npm ci

COPY web/ ./
RUN npm run build

# Stage 2: 运行后端服务并单端口托管前端 PWA（node server/src/index.js）
FROM node:22-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    SEED_SKIP_TEMPLATE=1

COPY package.json ./
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev

COPY server/src ./server/src
COPY server/config ./server/config
COPY --from=web-builder /app/web/dist ./web/dist

RUN mkdir -p /app/server/data

VOLUME ["/app/server/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# 首次空库自动灌入字典与草稿种子（已有数据时自动跳过，不覆盖），随后 exec 启动主服务
CMD ["sh", "-c", "node server/src/seed/seed.js && exec node server/src/index.js"]
