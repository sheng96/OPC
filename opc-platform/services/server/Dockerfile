FROM node:22-bookworm AS tooling
WORKDIR /app
RUN npm install -g pnpm@10.15.0

FROM tooling AS dependency-manifest
WORKDIR /manifest
COPY package.json ./
COPY scripts/prepare-server-manifest.mjs ./
# 单独生成依赖清单，让仅修改版本号的发布复用依赖层。
RUN node prepare-server-manifest.mjs package.json dependencies.json

FROM tooling AS base
COPY --from=dependency-manifest /manifest/dependencies.json ./package.json
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/remote-protocol/package.json packages/remote-protocol/
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/

FROM base AS runtime-deps
RUN pnpm install --prod --frozen-lockfile --ignore-scripts && npm rebuild better-sqlite3 --no-audit --no-fund
COPY services/server/check-deps.mjs ./
RUN node check-deps.mjs

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY package.json tsconfig.base.json ./
COPY packages packages
COPY services/server/build.mjs services/server/tsconfig.json services/server/
COPY services/server/src services/server/src
RUN node services/server/build.mjs

# OCR 模型与业务源码无关，单独缓存，避免每次改代码都重复下载。
FROM node:22-bookworm-slim AS ocr-assets
WORKDIR /app
COPY scripts/fetch-ocr-assets.mjs scripts/ocr-proxy.mjs ./scripts/
ENV OCR_MODEL_MIRROR=0
RUN node scripts/fetch-ocr-assets.mjs

FROM base AS mobile-build
COPY apps/mobile/package.json apps/mobile/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY package.json tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/remote-protocol packages/remote-protocol
COPY apps/mobile apps/mobile
COPY services/server/build-mobile.mjs services/server/
RUN node services/server/build-mobile.mjs

FROM node:22-bookworm-slim AS server
WORKDIR /app
ENV NODE_ENV=production BUDDY_DATA_DIR=/data
# bubblewrap 用于兼容 sandbox 自检；curl 便于 Agent 排查网络；
# ca-certificates 是容器内所有 https 工具的根证书（slim 基础镜像不带）；
# python3 供 Agent 定时脚本使用，python3-venv 用于隔离安装依赖；
# tzdata 保证 TZ=Asia/Shanghai 在 Node 与 Python 里都生效。
# 最终镜像以 root 运行，让 Agent 能在容器内自行安装缺失依赖。
RUN apt-get update \
    && apt-get install -y --no-install-recommends bubblewrap curl chromium ca-certificates python3 python3-venv tzdata ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data \
    && chown node:node /data
COPY --from=runtime-deps /app/node_modules ./node_modules
COPY --from=build /app/services/server/dist ./dist
COPY resources/skills resources/skills
COPY resources/skill-packs resources/skill-packs
COPY --from=ocr-assets /app/resources/ocr ./resources/ocr
COPY services/server/admin.mjs ./
USER root
EXPOSE 18790
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:18790/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.mjs"]

FROM server AS with-mobile
COPY --from=mobile-build /app/services/server/mobile-ui ./mobile-ui
