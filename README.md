# auto-issue-cnb

QQ 机器人原型：监听聊天记录（QQ 官方机器人 API，WebSocket 接入），支持「讨论会话」模式——用 `/讨论 开始 <主题>`（如 `Issue567`）开启一场讨论，讨论期间的消息自动归入本场；`/讨论 结束` 时用 Deepseek 把本场讨论提炼成上下文总结，方便发给 AI 助手（Agent）去理解背景并执行。机器人不再自动创建 Issue，`/issue` 会引导用户到项目仓库直接提交。

## 工作原理

- 通过 WebSocket Gateway 接收消息事件：单聊全量（`C2C_MESSAGE_CREATE`）、群消息（`GROUP_AT_MESSAGE_CREATE`，开启「接收所有消息」后为 `GROUP_MESSAGE_CREATE` 全量）
- 消息按会话落盘到 `data/messages/*.jsonl`，每个会话只保留最近 `MESSAGE_MAX_RECORDS` 条（默认 1000）
- 图片/附件以 `[图片]` 占位符记录（Deepseek 无视觉）
- `/讨论 开始 <主题>`：开启一场讨论，后续消息记入 `data/discussions/{会话}.jsonl`（不再进普通记录）
- `/讨论 结束`：把本场讨论记录 + `background.md` 项目背景 + 主题 → Deepseek 生成结构化上下文总结（讨论背景/核心结论/待办与下一步/关键细节）→ 返回 Markdown 总结，可直接转发给 AI 助手执行
- `/issue` 触发：不再自动创建，回复项目仓库链接引导用户直接提交

## 指令

```
/讨论 开始 <主题>   开启一场讨论并指定主题（如：/讨论 开始 Issue567 夜间数值平衡）
/讨论 状态           查看当前进行中的讨论（主题 + 已记录消息数）
/讨论 结束           结束本场讨论，输出上下文总结

/issue <需求描述>   引导到项目仓库直接提交 Issue（不再自动创建）
```

## 本地运行

```bash
cp .env.example .env   # 填入 QQ_APPID / QQ_SECRET / DEEPSEEK_API_KEY
bun run start          # 启动机器人
bun run demo           # 离线模拟一场讨论并总结（不连 QQ）
```

注意：机器人未上线时需在 `.env` 设 `QQ_SANDBOX=true`；群全量消息需在 [QQ 开放平台管理端](https://q.qq.com) 开启「接收所有消息」。

## Docker 部署

镜像只依赖 Bun，无需其他服务。推到 `main` 分支后 GitHub Actions 会自动构建镜像并发布到 GHCR（见 `.github/workflows/docker.yml`）：

- `ghcr.io/ji233-sun/auto-issue-cnb:latest`（main 分支最新）
- `ghcr.io/ji233-sun/auto-issue-cnb:sha-<commit>`（每次提交）

服务器上只需三样东西：`docker-compose.yml`、`.env`、`data/` 目录。

```bash
# 1. 仓库为私有时，GHCR 包默认也是私有，先登录（PAT 需 read:packages 权限）
echo <GITHUB_PAT> | docker login ghcr.io -u <github用户名> --password-stdin

# 2. 准备配置
cp .env.example .env   # 填好所有凭据

# 3. 拉取镜像并启动
docker compose pull
docker compose up -d

# 4. 看日志
docker compose logs -f
```

- 聊天记录持久化在 `./data`（已挂载进容器）
- 更新到最新镜像：`docker compose pull && docker compose up -d`
- 本地自行构建：把 compose 里的 `image:` 换成 `build: .`，然后 `docker compose up -d --build`
- 停止：`docker compose down`
