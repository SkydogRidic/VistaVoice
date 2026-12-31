# 第四阶段 · 本机/局域网与生产 Docker/HTTPS 部署（第 26 项）

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 26 项。
> 生产文件位于 `deploy/prod/`；本机 Windows 一键脚本位于 `deploy/dev/start-lan.ps1`。

## 1. 两种运行方式

| 方式 | 适用场景 | 数据库 | TTS | 入口 |
| --- | --- | --- | --- | --- |
| 本机/局域网（Windows） | 开发、演示、同一 Wi-Fi 下手机联调 | SQLite（默认）或本机 Docker PostgreSQL | 本机 F5-TTS（`-WithTts`，测试用）；豆包也可配置 | `start-local-test.ps1` / `deploy/dev/start-lan.ps1`，Vite 5174 + API 8765 |
| 生产（Linux Docker Compose） | 云服务器/正式对外 | PostgreSQL 16 容器 + 持久化卷 | 默认豆包；F5 不在 compose 中启动 | nginx 同源前端 + API 反代（`WEB_PORT`，默认 8080），可选 Caddy HTTPS 80/443 |

两种方式都只改环境变量/配置文件，不改业务代码；客户端都通过 APP/页面内的服务器地址连接，不内嵌服务端。

## 2. 本机 / 局域网（Windows 服务器）

### 2.1 一键启动

```powershell
# 仅启动 API + 前端（沿用现有 backend/.env 与 config.yaml；默认 SQLite 或已配置的 PostgreSQL）
powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1
# 同时启动本机 F5-TTS worker（需要 .venv-f5 与模型，首次加载较慢）
powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1 -WithTts
# 先用 Docker 启动 PostgreSQL 16 并改用 PostgreSQL（需要 Docker Desktop；也可先手工启动 PG）
powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1 -WithPostgres
# 停止（等价于 stop-local-test.ps1）
powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1 -Stop
```

- 后端监听 `0.0.0.0:8765`，前端 Vite 监听 `0.0.0.0:5174`；脚本会探测首选局域网 IPv4，
  自动设置 `VV_PUBLIC_BASE_URL=http://<局域网IP>:8765`（未手动设置时），并打印手机 APP 可填写的地址。
- 手机与电脑需在同一局域网；Windows 防火墙放行 TCP 8765（以及调试用的 5174，仅调试需要）。
- Android 调试包填 `http://<局域网IP>:8765`；管理端安装包/浏览器用入口页的「服务器设置」填写同一地址。
- 停止：`start-lan.ps1 -Stop`（或 `start-local-test.bat -Stop`），日志在 `.runtime-temp\local-test-*.log`。
- 需要 HTTPS/公网时改用第 3 节生产 Compose（或将本机 API 放到 Caddy/Nginx 后）。

已验证：后端 `0.0.0.0:8765` 可被本机与局域网访问（沿用第一至三阶段真机/浏览器记录），
`GET /health` 返回 `ok/database/database_ok/version=0.5.0`；前端 `0.0.0.0:5174` 可访问。
本次无真实手机连接，手机端局域网联调未在本轮复测。

### 2.2 从 SQLite 演示库升级到 PostgreSQL

沿用第一阶段迁移脚本（见 [postgres.md](../phase1/postgres.md)）：

```powershell
cd backend
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --dry-run
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py
```

迁移包含管理员、景区、景点、演出、知识文档/知识块、声线、日志等；第四阶段没有新增业务表，
PostgreSQL 由 Alembic `0001→0003` 管理（启动 `app.main` 时自动 `upgrade head`）。旧 SQLite 老库启动自动补列建表。

## 3. 生产部署（Linux + Docker Compose，可选 HTTPS）

### 3.1 拓扑

```text
浏览器 / Android APK / Tauri 管理端
            │  HTTP(S)  （SITE_ADDRESS / WEB_PORT）
            ▼
   caddy（可选 profile https，80/443 自动证书）
            │
            ▼
   web（nginx：静态前端 dist + /api /media /health /docs 反代，SSE 不缓冲）
            │
            ▼
   api（FastAPI + faster-whisper，VV_IMPORT_WORKER=0）
            │
            ├── db（postgres:16-alpine，卷 pgdata）
            ├── migrate（一次性：alembic upgrade head）
            └── worker（python -m app.worker，消费 import_task 队列）
   卷：pgdata / uploads / runtime（另有 models 只读挂载、caddy_data/caddy_config）
```

- API 与 worker 共用 `vistavoice-api` 镜像，只有启动命令不同；两者共享 `uploads`、`runtime`、`models` 卷。
- `web` 同源代理 `/api`（含 SSE，关闭 `proxy_buffering`，读超时 600s）、`/media`、`/health`、`/docs`；
  生产 API 不直接暴露端口，只经 web/Caddy 进入。
- `migrate` 在 `db` 健康后执行 Alembic；`api`/`worker` 等待 `migrate` 成功后启动。`api` 启动时
  `init_db()` 还会执行幂等的 `upgrade head` 与默认数据补齐（管理员、景区默认值等）。
- 单 worker/单 API 进程（进程内限流、导入队列、F5 队列均为单实例设计；多实例/外置队列属于远期项）。

### 3.2 准备

1. Linux 服务器安装 Docker Engine 24+ 与 Docker Compose v2；开放 `80/443`（HTTPS）或 `WEB_PORT`（HTTP）。
2. 获取代码（或发布包）。
3. **Live2D 示例资源不随仓库分发**。在构建镜像前于仓库根目录执行一次（二选一）：
   - Windows：`powershell -ExecutionPolicy Bypass -File .\download-avatar-models.ps1`
   - Linux/macOS：`bash download-avatar-models.sh`
   产物位于 `frontend/public/avatar/live2d/{models,previews}/`，会被前端 Docker 构建上下文打包
   （参考 [download-avatar-models.sh](../../download-avatar-models.sh) 与许可说明）。
4. 准备 `.env`：

```bash
cd deploy/prod
cp .env.example .env
# 生成随机密钥（十六进制，适合直接放进数据库 URL）
openssl rand -hex 24     # POSTGRES_PASSWORD
openssl rand -hex 32     # VV_JWT_SECRET
```

编辑 `.env`：至少设置 `POSTGRES_PASSWORD`、`VV_JWT_SECRET`、`VV_PUBLIC_BASE_URL`（HTTPS 域名）、
`XJ_LLM_API_KEY`、`DOUBAO_TTS_API_KEY`（或旧版 app_id/token）、`SITE_ADDRESS`（启用 HTTPS 时）。
`POSTGRES_PASSWORD` 请用字母数字/十六进制；若包含 `@ : /` 等字符，需自行 URL 编码或改用
`VV_DATABASE_URL` 覆盖（compose 默认用变量拼装 `postgresql://...@db:5432/...`）。

5. 可选：语音识别模型。把 `faster-whisper-large-v3` 目录放到 `deploy/prod/models/faster-whisper-large-v3/`
   （见 `models/.gitkeep` 说明）。没有模型时文字问答、登录、资料导入、图像/Live2D 不受影响，
   语音识别接口返回可读的 503「语音识别模型未就绪」。也可把 `VV_ASR_ENABLED=false` 关闭语音识别入口。

### 3.3 启动

```bash
cd deploy/prod
# HTTP（web 端口默认 8080；建议先用于冒烟）
docker compose up -d --build
docker compose ps
curl -s http://127.0.0.1:8080/health

# 启用 HTTPS（Caddy 自动申请 Let's Encrypt 证书；SITE_ADDRESS 域名需解析到本机且 80/443 可达）
docker compose --profile https up -d --build
docker compose ps
curl -s https://<SITE_ADDRESS>/health
```

- 仅 HTTP 时建议把 `WEB_PORT` 绑定到内网/回环，例如 `WEB_PORT=127.0.0.1:8080`（compose 会映射为
  `127.0.0.1:8080:80`），由外层 Caddy/Nginx/云负载均衡终止 TLS。
- 启用 `https` profile 后，可把 `WEB_PORT` 改为 `127.0.0.1:8080` 或停止 `web` 的公网映射，只让 Caddy 暴露 80/443。
- 内网/自签证书场景：在 `Caddyfile` 中给站点加 `tls internal`（或在前面放单位自己的 Nginx + 证书）。
  Android **release** 包不信任自签证书，正式域名请使用受信任 CA（Let's Encrypt 等）；局域网调试请用 debug 包 + HTTP。
- 首次启动 `migrate` 自动建表；`api` 的 `init_db()` 补齐默认管理员（`admin / admin`）与景区默认组合。
  **首次登录后请立即在管理端「系统管理 → 用户与角色」重置管理员密码**（或新建管理员后禁用/重置原账号），
  并确认 `VV_JWT_SECRET` 已换成随机值。
- 查看日志：`docker compose logs -f api worker web caddy`；健康检查：`/health` 的 `ok/database_ok/version=0.5.0`。

### 3.4 验证（本次冒烟记录）

本机使用 WSL Ubuntu 的 Docker 29.1.3 / Compose 2.40.3 在本项目上执行（详见 [acceptance.md](./acceptance.md)）：

- `docker compose config -q` 通过，`docker compose build api web` 构建成功；
- `docker compose up -d` 启动 `db → migrate → api/worker → web`；`/health` 返回 `ok=true, database=postgresql, database_ok=true, version=0.5.0`；
- 通过 web(18080) 完成管理员登录、创建景区、上传背景图并访问 `/media/**`（修复了 nginx 静态后缀正则
  抢先匹配 `/media/*.png` 的问题，代理 location 使用 `^~`）、公开目录、SSE 事件流与浏览器管理端/游客端页面检查；
- Alembic 版本 `0003_phase3_voice_import`；worker 日志“资料导入 worker 已启动”；`backup.sh` → `restore.sh` 测试栈演练通过；
- 未在本机验证：真实域名 Let's Encrypt 证书（无公网域名）、真实豆包/F5 合成、真实 faster-whisper 模型推理。

## 4. 环境变量说明

| 变量 | 作用 | 说明/默认 |
| --- | --- | --- |
| `VV_DATABASE_URL` | PostgreSQL DSN | compose 自动注入；本地留空用 SQLite |
| `VV_JWT_SECRET` | 管理端/游客令牌签名密钥 | 必填强随机 |
| `VV_PUBLIC_BASE_URL` | 对外基础地址 | 生产填写 `https://域名`；媒体 URL 规则见契约 |
| `VV_CORS_ORIGINS` | 允许的浏览器来源 | 逗号分隔；Tauri 生产为 `http://tauri.localhost,https://tauri.localhost` |
| `VV_UPLOAD_DIR` / `VV_RUNTIME_DIR` | 上传与运行时配置目录 | compose 用卷 `/data/uploads`、`/data/runtime` |
| `VV_IMPORT_WORKER` / `VV_IMPORTS_WORKER_ENABLED` | 是否启动 API 进程内导入线程 | 生产 api 设 `0`，由独立 worker 消费 |
| `VV_VOICE_PROVIDER` | TTS provider（`doubao` / `local_f5` 等） | 生产默认 `doubao` |
| `VV_ASR_ENABLED` / `VV_ASR_MODEL_PATH` | 开关 ASR / faster-whisper 模型目录 | compose 默认 `/models/faster-whisper-large-v3` |
| `VV_LLM_API_BASE` / `VV_LLM_MODEL` / `VV_LLM_API_KEY` | 大模型地址/模型/密钥 | `XJ_LLM_API_KEY` 仍兼容；管理端保存的运行时配置优先 |
| `VV_TRIAL_DAILY_LIMIT` | 游客每日文字试聊额度 | 默认 3，后台可改 |
| `DOUBAO_TTS_API_KEY` / `DOUBAO_TTS_APP_ID` / `DOUBAO_TTS_ACCESS_TOKEN` | 豆包 TTS 凭据 | 只保存在服务器；也可在管理端「声音库/模型设置」保存到 runtime 卷 |
| `VV_VERSION` | 镜像 tag | 发布时设置为版本号（如 `1.0.0`） |
| `WEB_PORT` / `SITE_ADDRESS` | web 映射端口 / Caddy 站点地址 | 见 3.3 |

`backend/.env.example` 已补充部分变量说明；完整模板见 `deploy/prod/.env.example`。
认证、JWT、限流与上传限制的接口契约未变更（仍见 [contracts.md](./contracts.md)）。

## 5. 备份与恢复

```bash
cd deploy/prod
bash scripts/backup.sh                 # 备份到 ./backups/<时间戳>，默认保留最近 14 份
# 恢复（会停 api/worker/web，覆盖数据库与 uploads/runtime 卷，请先确认）
bash scripts/restore.sh ./backups 20261230-120000
```

- 备份内容：PostgreSQL `pg_dump --clean --if-exists --no-owner` SQL、`uploads` 卷 tar、`runtime` 卷 tar、`.env`（权限 600）。
  `backup.sh` 依赖 compose 项目名 `vistavoice` 的卷名（`vistavoice_uploads`、`vistavoice_runtime`）；
  如设置 `COMPOSE_PROJECT_NAME` 会按该名称找卷。
- 建议把备份目录同步到异地，并定期演练 `restore.sh`；恢复后检查 `/health`、管理员登录、媒体访问。
- 数据库结构迁移前请先备份；Alembic 回滚命令见 [data-model.md](../phase3/data-model.md) 与各阶段文档。
  本阶段未新增 Alembic 版本（仍为 `0003_phase3_voice_import` 为 head）。

## 6. 从本机搬到云服务器

1. 在本机准备数据：如仍用 SQLite，先按 2.2 迁到 PostgreSQL（本机 Docker PG）。
2. 备份本机 PostgreSQL（`pg_dump -Fc` 或 SQL）与上传文件（`backend/data/uploads/`）、运行时配置
   （`backend/data/runtime_settings.json`，含管理端保存的模型/语音配置，注意里面可能有密钥）。
3. 云服务器按第 3 节准备 `.env`（新域名、新随机 JWT、数据库密码、`VV_PUBLIC_BASE_URL=https://域名`），
   启动 `db` 并导入数据库；把上传文件恢复进 `uploads` 卷、`runtime_settings.json` 放进 `runtime` 卷
   （`docker run --rm -v vistavoice_runtime:/to -v "$PWD":/from alpine tar ...`）。
4. 重新构建镜像并启动 api/worker/web（+ caddy）；把 Android release APK 的服务器地址填为
   `https://域名`；Tauri 管理端在「服务器设置」填同一地址并重新登录。
5. 只需改环境变量、域名、密钥与模型/供应商配置，**不需要改业务代码**。

## 7. 升级与回滚

```bash
cd deploy/prod
bash scripts/backup.sh
# 拉取新代码/镜像后
docker compose up -d --build      # migrate 自动执行 alembic upgrade head
# 回滚：固定 VV_VERSION 到上一版本镜像并重新 up -d；数据库按 backup 的 SQL/卷恢复
```

- 生产 API 不自动重启进旧代码；回滚前先停 api/worker（或整栈），恢复备份后再用旧镜像启动。
- 文件与已上传资料不会随镜像更新丢失（卷持久化）；镜像重建不影响 `pgdata`/`uploads`/`runtime`。
- 若改了 `.env` 中的 `POSTGRES_PASSWORD`，需要同步数据库实际密码（本模板不支持自动改密）。

## 8. 安全与上线检查

- 更换默认管理员密码与 `VV_JWT_SECRET`；不要提交 `.env`、`runtime_settings.json`、上传样本、签名密钥。
- 公网只暴露 80/443（或受限 `WEB_PORT`）；不要把数据库 5432 暴露公网（本 compose 未映射）。
- 启用 HTTPS（Caddy 自动证书或前置反代）；Android release 包只接受 HTTPS。
- 仅允许可信来源 `VV_CORS_ORIGINS`；如不需要 `*` 请收紧。
- 上传目录、runtime 卷权限归容器内 `vistavoice`（uid 10001）；备份中的 `.env` 注意保密。
- 上线前核对 TTS/ASR/Live2D 许可、隐私说明与数据来源（见 README「安全与隐私」「许可证与第三方声明」）。

## 9. 常见问题

| 现象 | 处理 |
| --- | --- |
| `web` 返回 502 | 等 `api` 健康检查通过（`docker compose ps`）；查看 `docker compose logs api` 的数据库连接/迁移错误 |
| `api` 启动失败提示密码认证失败 | `.env` 的 `POSTGRES_PASSWORD` 与已有 `pgdata` 卷中初始化密码不一致；首次部署后改密码需在数据库内同步修改，或备份后重建卷 |
| Live2D 页面显示静态降级 | 构建镜像前未下载 `frontend/public/avatar/live2d/models`；执行下载脚本后重新 `docker compose build web` |
| 语音识别返回 503 | `deploy/prod/models/faster-whisper-large-v3/` 未放模型或 `VV_ASR_ENABLED=false`；按 3.2 放入模型并重启 api/worker |
| 语音合成报缺少密钥 | 在 `.env` 填 `DOUBAO_TTS_API_KEY` 或在管理端配置；查看 `docker compose logs api` 的可读错误 |
| 导入任务一直排队 | 查看 `docker compose logs worker`；确认 `api` 环境 `VV_IMPORT_WORKER=0` 且 `worker` 在运行、共享 `uploads` 卷 |
| 管理端/Android 连不上 | 检查地址、端口、防火墙、`VV_CORS_ORIGINS`；Android release 必须 `https://`；局域网 HTTP 用 debug 包 |
| 需要改管理员密码 | 登录管理端「系统管理 → 用户与角色」重置；或部署前修改 `backend/config.yaml` 的 `app.admin_password`（注意 runtime/DB 已初始化后可能不覆盖） |
