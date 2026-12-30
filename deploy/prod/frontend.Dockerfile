# VistaVoice 前端镜像：构建 React 站点并用 nginx 同源托管，反向代理 /api、/media、/health 到 API。
FROM node:22-alpine AS build
ARG NPM_REGISTRY=https://registry.npmjs.org
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm config set registry "$NPM_REGISTRY" && npm ci --no-audit --no-fund
COPY frontend/ ./
# 生产同源部署：前端默认请求当前页面来源（nginx 反代到 api:8765）。
ARG VITE_API_BASE=/
ENV VITE_API_BASE=${VITE_API_BASE}
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/prod/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 80
