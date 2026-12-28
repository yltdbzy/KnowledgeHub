# ---------- 构建阶段 ----------
FROM node:22-alpine AS build
WORKDIR /app

# 依赖层单独缓存，源码变更时不必重装依赖
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# Vite 在构建期把变量内联进产物，因此必须以构建参数传入
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_AI_BASE_URL=""
ARG VITE_AI_PROXY_URL=""
ARG VITE_AI_MODEL=""
ARG VITE_AI_EMBEDDING_MODEL=""
ARG VITE_AI_TOP_K=""

# 只在本次 build 进程中注入，避免密钥写进镜像 ENV 元数据（docker history 可见）
RUN VITE_SUPABASE_URL="$VITE_SUPABASE_URL" \
    VITE_SUPABASE_ANON_KEY="$VITE_SUPABASE_ANON_KEY" \
    VITE_AI_BASE_URL="$VITE_AI_BASE_URL" \
    VITE_AI_PROXY_URL="$VITE_AI_PROXY_URL" \
    VITE_AI_MODEL="$VITE_AI_MODEL" \
    VITE_AI_EMBEDDING_MODEL="$VITE_AI_EMBEDDING_MODEL" \
    VITE_AI_TOP_K="$VITE_AI_TOP_K" \
    npm run build

# ---------- 运行阶段 ----------
FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1
