# VistaVoice 第三阶段接口契约（路线与手动定位、服务器端语音、资料自动导入）

> 机器可读契约：[openapi.json](./openapi.json)（118 条路径，由
> `backend/scripts/export_openapi.py` 导出；第二阶段契约保留在
> [../phase2/openapi.json](../phase2/openapi.json)）。
> 生成类型：[schema.d.ts](../../frontend/src/api/schema.d.ts)
> （`cd frontend && npm run generate:api`）。
> 前两阶段契约继续有效，本文件只记录第三阶段新增/变更的接口与字段。

## 1. 基础约定补充

- 音频识别输入格式：**WAV / WebM / OGG / MP4 / M4A / MP3**，服务端按文件头魔数识别，
  不信任扩展名；单文件 ≤ 20 MiB，时长 ≤ 30 秒（`asr.max_duration_sec` 可配）。
- 回答语音输出格式：本机 F5-TTS 为 `audio/wav`，豆包为 `audio/mpeg`，以响应
  `Content-Type` 为准，`Cache-Control: no-store`。失败时只返回 `{"detail": "中文错误"}`
  JSON，不返回空音频或伪造音频。
- 游客端请求可带 `X-Device-Id`（匿名设备标识，最长 80 字符）和可选游客令牌。
  路线、定位记录按“登录账号优先，否则设备”归属与找回。
- 不新增任何地图、GPS 定位、经纬度或定位权限请求。
- 管理端资料导入写操作要求管理员角色 ≥ `operator`（super_admin / admin / operator），
  读取要求 ≥ `viewer`；游客端语音接口只接受游客令牌（管理员令牌不当作游客身份）。

## 2. 路线与手动定位（第 15 项）

既有接口保持不变，仅补充账号/设备归属：

| 方法 | 路径 | 变更 |
| --- | --- | --- |
| POST | `/api/public/routes/recommend` | 可选游客令牌与 `X-Device-Id`；生成的 `route_plan` 记录写入 `guest_user_id` / `device_id` |
| POST | `/api/public/routes/{route_id}/select` | 可选游客令牌；匿名设备上生成、尚未归属的路线在登录后选定时写入当前游客 `guest_user_id` |
| POST | `/api/public/locate` | 可选游客令牌与 `X-Device-Id`；记录写入 `locate_log`，响应新增 `id` |

新增：

- `GET /api/public/routes/mine?area_id=&limit=20`
  返回 `{items: [route...]}`。有游客令牌时返回该账号最近路线（跨设备），匿名时按
  `X-Device-Id` 返回最近路线；两者都没有时返回空列表。每项结构与路线接口一致
  （含 `stops`、`current_index`、`narration_state`、`status`）。
- `GET /api/public/locate/history?area_id=&limit=20`
  返回 `{items: [{id, area_id, mode, attraction_id, route_id, confidence, message,
  created_at, attraction_name}]}`，归属规则同上。

定位方式仍为：`auto`（不可用时按景区顺序盲导）、`qr`（二维码内容）、`manual`
（手动选景点）、`route`（按最近路线的当前站）。游客端「探索景点」页的“按路线定位”
改为从最近路线下拉选择，不再手填路线 ID。

## 3. 服务器端语音（第 16–18 项）

### 3.1 语音识别 ASR（第 16 项，既有接口补充契约）

`POST /api/public/asr/transcribe`（`multipart/form-data`，字段 `file`；必须游客登录）：

- 成功 `200`：
  `{text, language, duration_sec, took_ms, format, bytes}`
  （`format` 为 `wav/webm/ogg/mp4/m4a/mp3`，`bytes` 为上传字节数）。
- 未登录 `401`；空文件 / 不支持或无法识别的音频格式 / 超过 20 MiB / 超过 30 秒 `422`；
  模型未启用或未找到模型 `503`（`detail` 可读）。
- 识别在服务器 `faster-whisper` 完成；客户端不做本地识别。

### 3.2 回答语音合成（第 17 项，新增）

`POST /api/public/voice/answer`（必须游客登录）：

```json
{
  "area_id": "lingshan",
  "text": "回答正文，最长 2000 字",
  "voice_id": "可选；不传用当前生效声线",
  "speed": 1.0
}
```

- 声线解析：`voice_id` 不传时使用游客当前生效声线（账号保存配置 > 景区默认）；
  显式传 `voice_id` 时必须是该景区可用且已启用的就绪声线，否则 `422`。
- 文本上限：`voice.max_answer_chars`（默认 600）字；超出时在句末标点处截断，
  响应头 `X-VistaVoice-Truncated: 1`，未截断为 `0`。客户端仍展示完整文字回答。
- 成功 `200` 返回音频字节流，响应头另含 `X-VistaVoice-Voice-Id`。
- 未登录 `401`；景区不存在 `404`；没有可用声线 `409`；声线不可用/文本非法 `422`；
  供应商繁忙/未就绪 `503`；超时 `504`（两者带 `Retry-After: 2`）；其余供应商失败 `502`。
- 服务端处理：按声线 provider 分发 `local_f5` / `doubao`；豆包读取超时
  `voice.remote_timeout_sec`（默认 60 秒）、本机 F5 读取超时 `voice.local_timeout_sec`
  （默认 180 秒）；瞬时 502/504 重试 `voice.retries` 次（默认 1，间隔
  `voice.retry_backoff_sec`）；本机 F5 用并发队列（`voice.f5_max_concurrent` 默认 1，
  等待上限 `voice.f5_queue_timeout_sec` 默认 30 秒，超时返回 503 可读错误）。
- 既有 `POST /api/public/voice/sample`（声线试听）保持兼容，同样走上述超时/重试/队列；
  既有 `POST /api/public/voice/audio` 保留为旧入口，新客户端（对话回答、路线讲解）
  改用 `/voice/answer` 并携带当前所选声线。

### 3.3 游客语音输入与播放（第 18 项，客户端约定）

- 对话页按键说话：录音（WebM/M4A 等）→ `POST /api/public/asr/transcribe` →
  可编辑的识别文本 → 作为问题发送 → SSE 回答 → `POST /api/public/voice/answer` →
  播放音频并用 Web Audio 分析驱动 Live2D `ParamMouthOpenY`。
- 未登录点击麦克风/播放语音时客户端弹出登录提示；服务端同样拒绝（401）。
- 录音上限 30 秒，支持取消、重新录音、回放；权限拒绝/无设备/占用/识别失败/合成失败
  都有中文提示；首次自动播放被浏览器拦截时提示“请点击「再听一遍」”。

## 4. 资料自动导入（第 19–21 项，管理端）

所有接口前缀 `/api/admin`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/imports/meta` | 支持格式、大小上限、大模型是否已配置（不返回密钥） |
| GET | `/imports?area_id=&status=&limit=` | 任务列表 `{items: [task]}` |
| POST | `/imports` | `multipart/form-data`：`area_id` + `file`；同步校验并解析，成功后创建排队任务 `201`；同景区同内容 SHA-256 的未失败/未丢弃任务直接返回 `200` 并带 `reused: true` |
| GET | `/imports/{task_id}` | 任务详情（含 `drafts`） |
| GET | `/imports/{task_id}/drafts?kind=&status=` | 草稿列表 |
| POST | `/imports/{task_id}/retry` | 失败/已完成任务重新排队生成草稿（保留已发布草稿，清除旧待审草稿） |
| POST | `/imports/{task_id}/publish` | `{draft_ids?: [int]}`；不传发布全部待审草稿；单事务，失败整体回滚，重复调用幂等 |
| POST | `/imports/{task_id}/discard` | 丢弃任务全部待审草稿（已发布不受影响） |
| PATCH | `/drafts/{draft_id}` | 修改待审核草稿：`{title?, content?, fields?}` |
| POST | `/drafts/{draft_id}/discard` | 丢弃草稿 |
| POST | `/drafts/{draft_id}/restore` | 恢复为待审核 |
| POST | `/drafts/{draft_id}/split` | `{at, title?}`：知识块按字符位置拆成两条 |
| POST | `/drafts/merge` | `{draft_ids: [≥2], title?}`：合并同任务的知识块草稿 |

### 4.1 上传校验（第 19 项）

- 支持 `.docx`、`.xlsx`、`.csv`、`.md`、`.txt`、带文本层 `.pdf`；单文件 ≤ 20 MiB
  （`imports.max_bytes`）。
- 上传即拒绝且**不创建任务/草稿**：旧版 `.doc`/`.xls`、不支持扩展名、空文件、
  伪造或损坏的 docx/xlsx、二进制文本、加密 PDF、无文本层（扫描版）PDF、
  游客行为 Excel（表头含 `tourist_id/attraction_name/visit_date`，提示改走
  「知识库 → 上传明细表」专用入口）。
- 解析通过后保存原始文件到 `VV_UPLOAD_DIR/imports/<task_id>/<安全文件名>`，
  `file_sha256` 可追溯；`doc_kind` 自动识别为 `structured` 或 `long_doc`。
- 任务状态：`queued → parsing → extracting → draft_ready → published`；
  另有 `failed`、`discarded`。`progress` 0–100，`error` 为可读失败原因，
  `is_running` 标记排队/解析/抽取中。`meta` 记录格式、解析字数/块数、模型、分段数与
  分段失败信息。

### 4.2 草稿（第 20 项）

- 后台 worker（`imports.worker_enabled`，启动时恢复被中断的解析/抽取任务）调用服务器端
  LLM，按 `imports.segment_chars` 分段抽取（最多 `imports.max_segments` 段），生成三类草稿：
  - `knowledge`：`{title, content, fields: {attraction_name, attraction_id}}`
  - `attraction`：`fields: {name, location, params, core_function, culture, detail,
    highlights, performance_info, remark}`
  - `performance`：`fields: {attraction_name, show_time, duration_min, note}`
- 每条草稿带 `issues: [{level: "error"|"warn", code, field, message}]`：
  缺标题/缺正文/缺景点名/景点无任何字段/时间非 `HH:MM`/时长非法/关联景点不存在/
  同任务景点重名（error），与已有知识块或待审知识块重复/景点已存在（warn）。
- 大模型未配置、调用失败或输出不是合法 JSON/全部为空时任务 `failed` 并写明原因；
  未配置模型时可在模型设置中配置后调用 `retry`。
- 只生成草稿，**没有任何自动发布路径**；发布的资料带任务 #id、发布人与时间可追溯。

### 4.3 发布（第 21 项）

`POST /imports/{task_id}/publish` 成功返回：

```json
{
  "knowledge_chunks": 1, "knowledge_skipped": 0, "docs": 1,
  "attractions_created": 1, "attractions_updated": 0,
  "performances": 1, "performances_skipped": 0,
  "published_drafts": 3, "already_published": false,
  "task": { "...任务详情..." }
}
```

- 含 error 级别问题的待审草稿存在时整体拒绝（`422`），不写入任何数据。
- 发布顺序：知识文档/知识块（任务文档 `knowledge_doc_id`，版本 `import-<task_id>`，
  `status=approved`，`add_chunks` 同步向量化）→ 景点（同名只补空字段；新景点使用
  确定性编号 `att-<md5(area|name)[:10]>`）→ 演出场次（关联景点需已存在，重复场次跳过）。
  知识点草稿可在同任务景点发布后按名称回填 `attraction_id`。
- 发布在单个事务中执行：任何一步失败整体回滚，草稿仍为待审核，任务状态不变，
  接口返回可读错误；成功后每条草稿记录 `published_ref` / `published_at` / `published_by`。
- 幂等：再次调用不会重复写知识文档、知识块、景点或演出场次，返回
  `already_published: true`；与已有已发布知识块正文完全相同的草稿发布时跳过并计入
  `knowledge_skipped`。
- 原有 `POST /api/admin/docs`（手工上传/切块）、`/docs/{id}/rechunk`、`/chunks/*`
  以及行为 Excel 明细表入口保持不变。

## 5. 配置项补充

`backend/config.yaml` 新增（均可用测试/运行时缺省值兜底）：

```yaml
voice:
  max_answer_chars: 600
  remote_timeout_sec: 60
  local_timeout_sec: 180
  retries: 1
  retry_backoff_sec: 0.4
  f5_max_concurrent: 1
  f5_queue_timeout_sec: 30
imports:
  max_bytes: 20971520
  max_chars: 200000
  segment_chars: 5000
  max_segments: 12
  worker_enabled: true
  poll_seconds: 0.5
```

`backend/requirements.txt` 新增 `pypdf>=4.0`（文本层 PDF 解析）。
