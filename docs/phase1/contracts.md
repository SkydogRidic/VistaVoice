# VistaVoice 第一阶段接口契约（冻结基线）

> 机器可读契约：[openapi.json](./openapi.json)（92 条路径，由
> `backend/scripts/export_openapi.py` 从 FastAPI 导出）。
> 生成类型：[schema.d.ts](../../frontend/src/api/schema.d.ts)
> （`cd frontend && npm run generate:api`）。
> 变更规则：新增/修改接口、字段、枚举、错误响应、音频格式时，必须同时更新
> OpenAPI、本文档、前端类型并运行回归测试。

## 1. 基础约定

- 服务端默认监听 `0.0.0.0:8765`（`VV_HOST` / `VV_PORT` 覆盖），两端 APP 不内嵌服务端与数据库。
- 路由统一走 `/api/...`，并保留 `/api/v1/...` 等价别名（内部重写到 `/api/...`）。
- 请求/响应为 UTF-8 JSON；上传文件使用 `multipart/form-data`；对话流使用 SSE。
- 错误响应沿用 FastAPI 结构：`{"detail": "可直接展示的中文错误信息"}`；字段校验错误为
  `422` + `detail[]`。常见状态码：`400` 参数错误、`401` 未登录/令牌无效、
  `403` 被禁用或无权限、`404` 不存在、`409` 冲突、`422` 校验失败、
  `423` 连续输错锁定、`429` 限流或匿名试聊额度用完、`503` 依赖服务不可用。
- 时间字段为本地时间文本 `YYYY-MM-DD HH:MM:SS`（MySQL/SQLite 兼容风格，PostgreSQL 同样以 TEXT 存储）。
- `GET /health` 返回 `{ok, service, version, database, public_base_url, embedding, llm}`，
  `database` 为 `postgresql` 或 `sqlite`，用于 APP 连通性检查。

## 2. 鉴权与账号隔离

两套账号体系、两套存储、两套令牌 scope：

| 主体 | 账号表 | 登录接口 | JWT scope | 角色 | 可用接口 |
| --- | --- | --- | --- | --- | --- |
| 管理员 | `admin_user` | `POST /api/admin/login` | `admin` | `viewer/operator/admin/super_admin` | `/api/admin/*` |
| 游客 | `guest_user` | `POST /api/auth/guest/login` | `visitor` | `visitor` | `/api/auth/guest/*`、`/api/public/*` 中需登录的接口 |

- JWT HS256，签名密钥由 `app.secret` / `VV_JWT_SECRET` 配置；访问令牌默认 2 小时，
  刷新令牌默认 168 小时（`guest_refresh_token_hours` 可单独配置游客）。
- 游客令牌包含 `uid`、`ver`（账号 token_version）和刷新令牌 `jti`。禁用账号、
  管理员重置密码、游客登出都会提升 `ver` 并撤销全部刷新令牌，旧访问令牌立即失效。
- 刷新令牌轮换：`POST /api/auth/guest/refresh` 成功后旧刷新令牌作废，不能重放。
- 管理端 `require_admin/require_role` 拒绝 `scope=visitor`；游客端 `require_visitor`
  拒绝 `scope=admin`。旧版无 `scope` 的管理端令牌按 `admin` 兼容。
- 游客接口 `require_visitor` 仅用于需要登录的动作（语音识别/合成等）；
  浏览目录、浏览知识、搜索、路线接口保持匿名可访问。

### 2.1 游客账号接口

| 方法 | 路径 | 请求体 | 成功响应 |
| --- | --- | --- | --- |
| POST | `/api/auth/guest/register` | `{username?<40, email?<254, password 8–128}`；用户名/邮箱至少一项（仅邮箱时用邮箱作为用户名） | `201` 令牌包 |
| POST | `/api/auth/guest/login` | `{account, password}`，`account` 可传用户名或邮箱，大小写不敏感 | `200` 令牌包 |
| POST | `/api/auth/guest/refresh` | `{refresh_token}` | `200` 新令牌包（旧刷新令牌失效） |
| POST | `/api/auth/guest/logout` | 无（Bearer 游客访问令牌） | `{logged_out: true}` |
| GET | `/api/auth/guest/me` | 无（Bearer） | 游客公开资料 |

令牌包：

```json
{
  "access_token": "...", "token": "...", "refresh_token": "...",
  "token_type": "bearer", "expires_in": 7200,
  "role": "visitor", "scope": "visitor",
  "user": {"id": 1, "username": "alice", "email": "alice@example.com",
           "status": "active", "created_at": "...", "last_login_at": null}
}
```

注册规则：首版不验证邮箱、不发验证码、不做自助找回密码；用户名/邮箱均按
`casefold/lower` 去重；密码 PBKDF2-HMAC-SHA256 随机盐存储；连续失败 5 次锁定 15 分钟。

### 2.2 管理端游客账号与试聊配置

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/admin/guest-users?q=&status=&limit=&offset=` | admin+ | 游客账号列表/搜索，返回 `{items,total,limit,offset}` |
| PATCH | `/api/admin/guest-users/{id}` | admin+ | `{status?: "active"\|"disabled", password?}`；禁用/重置后旧令牌失效 |
| POST | `/api/admin/guest-users/{id}/reset-password` | admin+ | `{password}`（≥8 位） |
| GET | `/api/admin/settings/trial` | admin+ | 当前匿名试聊每日额度与来源 |
| PATCH | `/api/admin/settings/trial` | admin+ | `{daily_limit: 0–100000}`，写入 `system_setting`，新请求立即生效 |

## 3. 匿名浏览与试聊额度

- 未登录可浏览：`GET /api/public/scenes`、`/areas`、`/areas/{id}/attractions`、`/attractions/{id}`、
  `/chunks/{id}`、`GET /api/public/sessions/{session_id}` 等既有只读接口。
- 文字问答按 **设备号 + 客户端 IP + 自然日** 计数，默认每日 3 条（配置文件
  `trial.daily_limit`，管理后台覆盖值优先）。设备号由 APP 首次启动生成并保存在
  `localStorage`（`vv.device.id`），随请求头 `X-Device-Id` 发送；缺失/非法按 `unknown`。
- `POST /api/public/ask` 与 `POST /api/public/ask/stream` 对匿名请求消费一次额度；
  第 4 条返回 `429`，`detail` 提示登录，并带 `X-Trial-Limit`、`X-Trial-Remaining: 0`。
  登录游客、携带有效 `X-API-Key` 的第三方接入不计入。
- 计数在数据库中以条件 `UPDATE ... WHERE used < limit` 原子完成，并发请求不会超发。
- `GET /api/public/trial/quota`：匿名返回 `{logged_in:false, limited:true, day, limit, used,
  remaining, requires_login}`；登录游客返回 `{logged_in:true, limited:false, limit:null,
  used:0, remaining:null, requires_login:false}`。前端据此显示剩余条数并在
  `requires_login=true` 时引导登录。
- 匿名试聊记录只写既有 `qa_log`（`source` 保持原值），不并入任何游客账号历史；
  登录游客的跨设备历史属于第二阶段。
- 语音入口（`POST /api/public/asr/transcribe`、`POST /api/public/voice/audio`、
  `POST /api/public/voice/preview`）要求游客登录；管理端声音库使用独立的
  `POST /api/admin/asr/transcribe`（operator+）和既有管理端试听接口。

## 4. 音频契约（第一阶段冻结）

| 项目 | 约定 |
| --- | --- |
| ASR 上传 | `multipart/form-data`，字段名 `file`；接受 WAV / WebM / OGG / MP4(M4A) 等 PyAV 可解码格式（以内容识别，不依赖扩展名）；服务端硬限制 20 MiB，超过返回 `422`；客户端录音上限 30 秒并自动停止，服务端也会用 PyAV 先探测时长、超过 `asr.max_duration_sec`（默认 30 秒）在加载模型前拒绝；空文件 `422` |
| ASR 返回 | `{text, language, duration_sec, took_ms}`，`text` 最长 2000 字；模型不可用 `503`；仅游客/管理员登录后可用 |
| TTS 合成 | `POST /api/public/voice/audio`，`{area_id, text(1–1500 字), speed?(0.8–1.5)}`；成功返回音频字节流，`Content-Type` 以响应头为准（豆包/默认为 `audio/mpeg`，本机 F5 为 `audio/wav`），`Cache-Control: no-store`；失败返回 JSON 错误，不返回空音频或伪造音频 |
| 声线预览 | `POST /api/public/voice/preview`，`{area_id, text(1–300 字)}`，只返回声线参数与文本；合成音频由登录后 `/voice/audio` 提供 |
| 密钥边界 | TTS/ASR/LLM 密钥只在服务端环境变量或 `runtime_settings.json`，任何响应不返回密钥；客户端不做本地 ASR/TTS/LLM |

## 5. 媒体与资源地址

- 服务端不返回任何写死的 `127.0.0.1` 媒体地址。需要绝对地址时用
  `app.public_base_url` / `VV_PUBLIC_BASE_URL` 拼接；未配置时返回相对路径
  （如 Live2D 目录种子中的 `/avatar/live2d/models/...`），由 APP 以自身资源根或
  服务器地址解析。
- 客户端可配置的服务器地址保存在 `localStorage` 的 `vv.api.base`；构建期默认值
  为 `VITE_API_BASE`，均未配置时网页调试回退 `http://127.0.0.1:8765`，原生壳则
  先展示服务器配置页。所有 API 请求在运行期读取 `apiBase()`，改地址无需重打包。
- Tauri/Capacitor 壳通过远程 API 访问服务器；CORS 由 `app.cors_origins` /
  `VV_CORS_ORIGINS` 配置（默认 `*` 便于局域网调试，生产改为具体来源）。

## 6. 既有接口兼容

登录、知识库、切块、检索、路线、情绪、报告、大屏、声音库、技能、模型设置、
审计、API Key 等原有接口和字段保持可用；`/api/public/ask` 响应仅新增可选
`trial_quota` 字段（匿名时返回），不影响旧客户端。
