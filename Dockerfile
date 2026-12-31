FROM node:22-alpine
LABEL maintainer="LceAn <lcean@users.noreply.github.com>"
LABEL version="1.100.1"
WORKDIR /app
COPY HTML/ ./HTML/
# serve.mjs 在启动时 import 下面这些模块，少拷任何一个容器都起不来；
# scripts/validate.mjs 会核对这份清单与各模块的本地 import 是否一致
COPY scripts/serve.mjs scripts/config-store.mjs scripts/catalog-service.mjs scripts/mcp-client.mjs scripts/scan-catalog.mjs scripts/scan-local.mjs scripts/host-network.mjs scripts/data-dir.mjs scripts/net-rules.mjs scripts/api-token.mjs scripts/hosts.mjs scripts/service-meta.mjs scripts/favicon-service.mjs scripts/skills-repo.mjs ./scripts/
# /api/server/status 从上级目录读版本号；镜像里没有这个文件时接口只能返回 unknown
COPY package.json ./package.json
ENV SERVE_HOST=0.0.0.0 LNP_DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/api/config').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "scripts/serve.mjs", "8080"]
