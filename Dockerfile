# 运行时仅需 Bun（CNB Issue 走 OpenAPI，无其他外部依赖）
FROM oven/bun:1-debian

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY scripts ./scripts
COPY background.md ./

# 聊天记录通过 volume 挂到 /app/data 持久化；配置通过 env_file 注入
CMD ["bun", "run", "src/index.ts"]
