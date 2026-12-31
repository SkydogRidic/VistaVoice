# 第四阶段契约变更说明

> 基线：第三阶段契约（[../phase3/contracts.md](../phase3/contracts.md)，118 条路径）。
> 本阶段**未新增/删除/修改任何 `/api/**` 路径、请求体、响应体或鉴权规则**；
> 机器可读契约已按新版本号导出到 [openapi.json](./openapi.json)，TypeScript 类型由
> `npm run generate:api` 重新生成（`frontend/src/api/schema.d.ts`）。

## 1. API 版本

- FastAPI `version`：`0.4.0 → 0.5.0`；`GET /health` 的 `version` 同步为 `0.5.0`，其余字段不变。
- OpenAPI 路径数量仍为 118（与第三阶段一致），仅 `info.version` 变化。

## 2. 服务端配置/部署契约（非 HTTP 接口）

新增/明确的环境变量覆盖（`backend/app/config.py`、`backend/app/services/llm.py`）：

| 环境变量 | 覆盖配置 | 值 | 说明 |
| --- | --- | --- | --- |
| `VV_IMPORT_WORKER` / `VV_IMPORTS_WORKER_ENABLED` | `imports.worker_enabled` | 布尔（`1/true/yes/on`） | 生产 API 设 `0`，交由独立 worker 消费队列 |
| `VV_VOICE_PROVIDER` | `voice.provider` | 字符串 | 生产默认 `doubao` |
| `VV_ASR_ENABLED` | `asr.enabled` | 布尔 | 关闭语音识别入口 |
| `VV_ASR_MODEL_PATH` | `asr.model_path` | 容器内路径 | 例如 `/models/faster-whisper-large-v3` |
| `VV_LLM_API_KEY` | `llm.api_key` 回退密钥 | 字符串 | 与 `XJ_LLM_API_KEY` 等价；管理端保存的 key / yaml 中的 key 仍优先 |
| `VV_LLM_API_BASE` | `llm.api_base` | URL | 部署时覆盖；管理端保存的运行时配置仍优先 |
| `VV_LLM_MODEL` | `llm.model` | 字符串 | 同上 |

仍兼容的旧变量：`XJ_LLM_API_KEY`、`XJ_ASR_MODEL_PATH`、`XJ_LOCAL_TTS_URL`、`XJ_LOCAL_TTS_PYTHON`、
`DOUBAO_TTS_API_KEY / APP_ID / ACCESS_TOKEN`。完整模板见 `deploy/prod/.env.example`。

## 3. 新增运行时入口

- `python -m app.worker`（`backend/app/worker.py`）：独立导入 worker；启动时把 `parsing/extracting`
  的中断任务重排为 `queued`，随后按 `imports.poll_seconds` 轮询 `run_pending(limit=1)`；
  收到 SIGINT/SIGTERM 优雅退出。不改变任何 HTTP 接口语义。

## 4. 客户端运行时契约

- **离线缓存 key**（localStorage 前缀 `vv.cache.v1.`）：`scenes`、`areas`、`attractions:<areaId>`、
  `attraction:<attractionId>`、`guideOptions:<areaId>`、`guideConfig:<guestUserId>:<areaId>`、`chunk:<chunkId>`；
  背景图使用 Cache Storage `vv-media-v1`。缓存条目结构 `{schema:1, savedAt, data}`。
  （详见 [offline.md](./offline.md)。）这是客户端内部契约，服务端不读取这些 key。
- **网络错误语义**：客户端把连接失败统一为 `ApiError(status=0, message)`，消息包含「需要联网」/「当前网络不可用」；
  HTTP 4xx/5xx 仍保留服务端 `detail`。管理端/游客端据此决定是否显示离线横幅或可重试提示。
- **同源部署**：`VITE_API_BASE=/` 或 `same-origin` 表示使用当前页面 origin（Docker 生产镜像默认如此）；
  Android/Tauri 原生壳仍要求填写完整远程地址，不回退 `127.0.0.1`/`localhost`。
- **Android 网络策略**：debug 允许明文 HTTP；release 禁止明文（`network_security_config` 覆盖为
  `cleartextTrafficPermitted=false`），服务器地址必须为 `https://`。
- **媒体 URL**：仍按第三阶段规则——`/media/**` 由客户端拼当前服务器地址，或由 `VV_PUBLIC_BASE_URL` 提供绝对地址；
  客户端离线时使用 Cache Storage 中的副本（blob URL），不改变服务端响应。

## 5. 向后兼容

- 第一至第三阶段的网页入口、接口、数据库结构与 `docs/phase1..3/openapi.json` 保留。
- `app.main` 启动行为只新增环境开关；未设置新环境变量时默认行为与原配置一致。
- 测试基线：~189 项旧后端测试继续通过；前端 30 项旧测试继续通过（本阶段新增测试见 acceptance.md）。
