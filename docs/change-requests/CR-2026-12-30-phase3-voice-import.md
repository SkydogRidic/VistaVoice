# 变更请求：完成第三阶段路线定位、服务器端语音与资料自动导入

| 项目 | 内容 |
| --- | --- |
| 变更编号 | CR-2026-12-30-002 |
| 提出日期 | 2026-12-30 |
| 状态 | 已提交评审 |
| 变更类型 | 功能开发、数据模型与迁移、接口契约、管理端/游客端页面、测试与文档 |
| 分支 | `feat/phase3-voice-import` |
| PR 标题 | `feat: 完成第三阶段路线与手动定位、服务器端语音与资料自动导入` |
| 变更基线 | `main` @ `025a5a0`（已包含第二阶段 PR #11；参见 [CR-2026-12-30-001](./CR-2026-12-30-phase2-guide-live2d.md)） |
| 关联 PR | [#12](https://github.com/SkydogRidic/VistaVoice/pull/12) |
| 关联路线图 | [feature-roadmap.md](../feature-roadmap.md) 第三阶段（第 15–21 项） |

## 1. 背景与目标

第一、二阶段已完成账号与远程壳、景区素材与“我的导游”、Live2D 与按账号文本对话；但路线/定位记录尚未关联账号或设备，回答语音仍走旧形象绑定的 `/voice/audio`（与游客所选声线不统一），资料只能手工上传切块，且缺少服务器端按键说话到语音回答的完整链路与 LLM 草稿审核发布流程。

本次变更的目标（对应路线图第 15–21 项）：

- 路线推荐与手动/扫码/按路线顺序的“我在哪个景点”继续无地图/GPS 可用，并把路线、定位记录关联到登录账号或匿名设备，重开 APP/换设备可找回；
- 服务端 ASR 明确音频格式/大小/时长契约与可读错误；回答语音与声线试听按声线 provider 合成，支持游客所选声线、超时/重试/并发队列与文本限长；
- 游客端按键说话 → 服务器识别 → 提问 → 服务器回答语音 → 播放并驱动 Live2D 口型；未登录不能用语音；首次交互自动播放失败有明确提示；
- 管理端支持上传 `.docx/.xlsx/.csv/.md/.txt` 与带文本层 `.pdf`，自动识别类型并保存原件；后台 worker 调用服务器 LLM 生成知识块/景点/演出场次草稿；管理员编辑/拆分/合并/丢弃后确认发布，发布单事务、失败回滚、重复发布幂等；
- 保持前两阶段功能与旧接口兼容，且不新增地图/GPS、iOS、自定义形象、扫描 PDF OCR 等范围外功能。

## 2. 变更内容

> 基线说明：第二阶段已通过 PR #11 合并到 `main`（`025a5a0`）；本 CR 分支 `feat/phase3-voice-import` 以该基线创建，只包含第三阶段新增/修改的文件（`schema.sql`、`main.py`、`voice.py`、`Chat.tsx`、`types.ts` 等共享文件均基于第二阶段已合并版本继续增量）。

### 2.1 数据模型与迁移

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [backend/app/schema.sql](../../backend/app/schema.sql) | 修改 | `route_plan` 新增 `guest_user_id`、`device_id`；新增 `locate_log`、`import_task`、`import_draft` 表及索引 |
| [backend/app/db.py](../../backend/app/db.py) | 修改 | SQLite 老库启动时自动补 `route_plan` 两列；新表由 `schema.sql` 的 `CREATE TABLE IF NOT EXISTS` 补齐 |
| [backend/alembic/versions/0003_phase3_voice_import.py](../../backend/alembic/versions/0003_phase3_voice_import.py) | 新增 | PostgreSQL 增量迁移 `0003_phase3_voice_import`：加列、建表、建索引，可重复执行并可回滚 |
| [backend/app/pg_compat.py](../../backend/app/pg_compat.py) | 修改 | PostgreSQL 兼容层的自增表集合加入 `locate_log`、`import_task`、`import_draft` |

### 2.2 后端接口与能力

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [backend/app/services/routing.py](../../backend/app/services/routing.py) | 修改 | `recommend()` 写入游客/设备归属；新增 `list_routes()` 与 `locate_history()`；`locate()` 记录 `locate_log` 并返回记录 `id` |
| [backend/app/routers/visitor.py](../../backend/app/routers/visitor.py) | 修改 | 路线推荐/定位接收可选游客令牌与 `X-Device-Id`；登录后选定匿名路线归属当前账号；新增 `GET /api/public/routes/mine`、`GET /api/public/locate/history` |
| [backend/app/services/asr.py](../../backend/app/services/asr.py) | 修改 | 按魔数识别 WAV/WebM/OGG/MP4/M4A/MP3；新增 `validate_audio()`；状态补充格式/大小/时长上限；识别结果返回 `format`、`bytes` |
| [backend/app/routers/public.py](../../backend/app/routers/public.py) | 修改 | ASR 上传读取上限改用 `asr.MAX_BYTES`（其余公共问答行为不变） |
| [backend/app/services/voice.py](../../backend/app/services/voice.py) | 修改 | 回答文本规范化与句末截断 `prepare_answer_text()`；豆包/F5 读取超时；瞬时 502/504 重试；F5 并发队列（信号量）；停用声线拒绝合成；`synthesize()` 的 `fmt` 可按 provider 自动选择；超时统一映射 504 |
| [backend/app/routers/guide_public.py](../../backend/app/routers/guide_public.py) | 修改 | 新增 `POST /api/public/voice/answer`：使用游客当前生效声线（账号配置 > 景区默认），校验景区可用范围，限长截断并返回 `X-VistaVoice-Truncated`、`X-VistaVoice-Voice-Id`，供应商错误带 `Retry-After` |
| [backend/app/services/imports.py](../../backend/app/services/imports.py) | 新增 | 资料上传解析与类型识别、任务队列与进程内 worker、分段 LLM 草稿抽取、校验/去重、草稿编辑/拆分/合并/丢弃/恢复、单事务发布与幂等 |
| [backend/app/routers/admin_imports.py](../../backend/app/routers/admin_imports.py) | 新增 | 管理端 `/api/admin/imports*` 与 `/api/admin/drafts/*` 接口；读取要求 `viewer` 及以上，写操作要求 `operator` 及以上 |
| [backend/app/main.py](../../backend/app/main.py) | 修改 | 注册 `admin_imports` 路由；lifespan 中启动/停止导入 worker；API 版本提升到 `0.4.0` |
| [backend/config.yaml](../../backend/config.yaml) | 修改 | 新增 `voice.*`（回答字数上限、超时、重试、F5 并发/队列等待）与 `imports.*`（文件上限、代码抽取分段、worker 开关/轮询间隔） |
| [backend/requirements.txt](../../backend/requirements.txt) | 修改 | 新增 `pypdf>=4.0` 用于带文本层 PDF 的文字抽取 |
| [backend/scripts/export_openapi.py](../../backend/scripts/export_openapi.py) | 修改 | 当前 OpenAPI 导出到 `docs/phase3/openapi.json`（前两阶段基线保留） |

新增/变更接口摘要：

- 游客端：`GET /api/public/routes/mine`、`GET /api/public/locate/history`、`POST /api/public/voice/answer`；`POST /api/public/routes/recommend`、`POST /api/public/locate`、`POST /api/public/routes/{id}/select` 兼容可选游客令牌与 `X-Device-Id`；`POST /api/public/asr/transcribe` 仅扩展校验与返回字段。
- 管理端：`GET /api/admin/imports/meta`、`GET/POST /api/admin/imports`、`GET /api/admin/imports/{task_id}`、`GET /api/admin/imports/{task_id}/drafts`、`POST /api/admin/imports/{task_id}/retry`、`POST /api/admin/imports/{task_id}/publish`、`POST /api/admin/imports/{task_id}/discard`、`PATCH /api/admin/drafts/{draft_id}`、`POST /api/admin/drafts/{draft_id}/discard|restore|split`、`POST /api/admin/drafts/merge`。
- 兼容保留：`POST /api/public/voice/audio` 仍可用；`/api/public/voice/sample` 保持原路径并复用新的超时/重试/队列；原有手工知识库上传/重切/块审核与行为 Excel 明细表入口不变。

关键契约规则：

- ASR：WAV/WebM/OGG/MP4/M4A/MP3，按文件头识别；≤ 20 MiB；默认 ≤ 30 秒；必须游客登录。
- 回答语音：文本上限默认 600 字（`voice.max_answer_chars`），超出在句末截断并返回响应头；`voice_id` 必须是该景区可用且已启用的就绪声线；F5 默认同时 1 个合成请求、队列等待超时返回 503。
- 导入任务状态：`queued / parsing / extracting / draft_ready / published / discarded / failed`；草稿类型 `knowledge / attraction / performance`，状态 `pending / published / discarded`，问题级别 `error / warn`；含 `error` 的草稿发布时整体拒绝（422）。
- 上传即拒绝且不产生脏任务/草稿：旧 `.doc/.xls`、不支持扩展名、空文件、损坏/伪造 Office 文件、二进制文本、加密 PDF、无文本层扫描 PDF、游客行为 Excel（提示改走明细表专用入口）。
- 发布：同一事务写入知识文档/知识块（`approved`，`add_chunks` 触发向量化）、景点（同名只补空字段，新景点使用确定性 `att-<md5>` 编号）、演出场次；记录发布人与时间；重复调用返回 `already_published`，不重复写入；失败整体回滚。
- 只生成草稿，没有自动发布路径；LLM 未配置/失败/输出不合格时任务 `failed` 并写明原因，可配置后 `retry`。

### 2.3 管理端前端

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/admin/Imports.tsx](../../frontend/src/admin/Imports.tsx) | 新增 | “资料导入”页：选择景区上传、任务列表/进度/失败原因自动刷新、重试、草稿分组审核（知识块/景点/演出字段编辑）、拆分、合并、丢弃/恢复、发布所选/全部待审、丢弃待审 |
| [frontend/src/App.tsx](../../frontend/src/App.tsx)、[AdminLayout.tsx](../../frontend/src/admin/AdminLayout.tsx)、[AuthContext.tsx](../../frontend/src/auth/AuthContext.tsx) | 修改 | 增加 `/admin/imports` 懒加载路由、导航/标题与 `imports` 权限（super_admin/admin/operator） |

### 2.4 游客端前端

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/visitor/RoutePlan.tsx](../../frontend/src/visitor/RoutePlan.tsx) | 修改 | 生成路线携带 `session_id`；加载并展示“最近路线”，可恢复上次讲解进度；讲解播放改用 `/api/public/voice/answer` 并携带当前所选声线 |
| [frontend/src/visitor/Locate.tsx](../../frontend/src/visitor/Locate.tsx) | 修改 | “按路线定位”从最近路线下拉选择；展示“最近定位”记录并可跳转景点；保留扫码内容/手动选择/自动盲导 |
| [frontend/src/visitor/Chat.tsx](../../frontend/src/visitor/Chat.tsx) | 修改 | 回答语音/重播/主动讲解使用“我的导游”当前生效声线与景区 id；语音合成失败/自动播放被拦截给出可读提示；录音/识别文案改为“上传服务器识别”（不做本地识别） |
| [frontend/src/avatar/types.ts](../../frontend/src/avatar/types.ts)、[DigitalHumanStage.tsx](../../frontend/src/avatar/DigitalHumanStage.tsx)、[live2d.ts](../../frontend/src/avatar/live2d.ts) | 修改 | `SpeakPayload/SpeakRequest` 增加 `voiceId/areaId`；Live2D 适配器改用 `/api/public/voice/answer`，区分 401/503/504 错误与自动播放被阻止提示，继续用音频能量驱动口型 |

### 2.5 API 类型与客户端封装

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/api/types.ts](../../frontend/src/api/types.ts) | 修改 | 新增 `RouteStateResult`、`LocateRecord`、`ImportTask`、`ImportDraft`、`ImportIssue`、`ImportMeta`、`ImportPublishResult`；`LocateResult` 增加 `id/ask_back` |
| [frontend/src/api/endpoints.ts](../../frontend/src/api/endpoints.ts) | 修改 | 修正 `routeState` 返回类型；新增 `routesMine`、`locateHistory`、`voiceAnswer` 及管理端导入/草稿全部 API 方法 |
| [frontend/src/api/schema.d.ts](../../frontend/src/api/schema.d.ts) | 修改 | 由第三阶段 OpenAPI（118 条路径）重新生成（工作区同时含第二阶段增量，拆分提交时需按阶段重新生成） |
| [frontend/package.json](../../frontend/package.json) | 修改 | `generate:api` 改为读取 `docs/phase3/openapi.json` |

### 2.6 契约、文档与测试

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [docs/phase3/contracts.md](../phase3/contracts.md) | 新增 | 第三阶段接口契约（路线/定位、ASR、回答语音、导入任务/草稿/发布、配置项） |
| [docs/phase3/data-model.md](../phase3/data-model.md) | 新增 | 新表/新列、文件存储、Alembic `0003` 迁移/备份/回滚与核对 SQL |
| [docs/phase3/acceptance.md](../phase3/acceptance.md) | 新增 | 自动化/浏览器冒烟结果与第 15–21 项验收清单、复跑步骤 |
| [docs/phase3/openapi.json](../phase3/openapi.json) | 新增 | 第三阶段 OpenAPI（118 条路径） |
| `docs/phase3/phase3-admin-imports.png`、`phase3-visitor-route.png`、`phase3-visitor-locate.png`、`phase3-visitor-chat.png` | 新增 | 浏览器冒烟截图（管理端导入审核、游客端路线/定位/对话） |
| [backend/tests/test_phase3_voice_import.py](../../backend/tests/test_phase3_voice_import.py) | 新增 | 9 项第三阶段后端测试：路线/定位归属与隔离、ASR 契约、回答语音、TTS 重试/队列/超时、各格式解析与拒绝、LLM 草稿校验/审核/发布/幂等、拆分/合并/重试、发布回滚 |
| [backend/scripts/phase3_smoke_server.py](../../backend/scripts/phase3_smoke_server.py) | 新增 | 浏览器冒烟用本机服务：真实 FastAPI + 临时 SQLite，仅替身 LLM/ASR/TTS |
| [frontend/test/phase3-ui-check.mjs](../../frontend/test/phase3-ui-check.mjs) | 新增 | Playwright/Edge 浏览器冒烟：管理端上传→草稿→发布→检索命中；游客端最近路线恢复、按路线定位、文本对话与回答语音/ASR 接口 |
| [README.md](../../README.md)、[README.zh-CN.md](../../README.zh-CN.md) | 修改 | 增加第三阶段说明、文档入口、运行/配置说明 |
| [docs/change-requests/CR-2026-12-30-phase3-voice-import.md](./CR-2026-12-30-phase3-voice-import.md) | 新增 | 本变更请求文档 |

## 3. 行为与兼容性影响

- 数据库变更全部为增量：PostgreSQL 由 Alembic `0003_phase3_voice_import` 执行；SQLite 老库启动自动补列/建表。既有业务表结构不变，发布只写入 `knowledge_doc/knowledge_chunk/attraction/performance`。
- 路由/定位响应只新增字段（`locate` 增加 `id`）；既有匿名调用不传令牌/设备头仍可用，旧数据 `guest_user_id` 为 NULL、`device_id` 为空串时按匿名/无归属处理。
- `POST /api/public/voice/audio` 保留；新客户端改用 `/api/public/voice/answer`。`/api/public/voice/sample` 路径与返回类型不变，但会经过新的超时/重试/F5 队列；停用声线会被拒绝。
- 回答语音超过 `voice.max_answer_chars` 时只截断音频文本并在响应头标记，不改变聊天文字内容。
- 导入 worker 为单进程内后台线程，按 `imports.worker_enabled` 启动（生产 `config.yaml` 为 true；测试无 `imports` 配置时默认不启动，由 `process_task()/run_pending()` 同步驱动）；启动时把停在 `parsing/extracting` 的任务重新排队。
- 导入新文件保存到 `VV_UPLOAD_DIR/imports/<task_id>/<安全文件名>`；不改变既有 `areas/`、`voices/` 与知识文档源文件路径规则。
- 范围控制：未引入地图/GPS/定位权限、iOS、自定义形象、扫描 PDF OCR、旧 `.doc/.xls`、离线/打包/生产部署（第四阶段）。

## 4. 验证记录

| 验证项 | 结果 |
| --- | --- |
| 后端 SQLite 全量测试 | `189 passed, 2 skipped`（2 项为 PostgreSQL 专属，未设置 `VV_TEST_PG_URL` 时跳过；较第二阶段新增 9 项第三阶段测试） |
| 前端静态检查 | `npm run typecheck` 通过 |
| 前端单元测试 | `npm test`：Vitest 6 个文件 30 项全部通过 |
| 前端生产构建 | `npm run build` 通过（仅 Vite 大 chunk 提示） |
| OpenAPI 与类型 | `backend/scripts/export_openapi.py` 导出 `docs/phase3/openapi.json`（118 条路径）；`npm run generate:api` 重新生成 `src/api/schema.d.ts` |
| Alembic 脚本 | `alembic heads` 为 `0003_phase3_voice_import (head)`；`0003` 与新增 Python 模块 `py_compile` 通过 |
| 浏览器 UI 冒烟 | `frontend/test/phase3-ui-check.mjs` 通过（真实 FastAPI + 临时 SQLite + 前端 preview；LLM/ASR/TTS 用测试替身）：管理端上传 `.txt` → worker 生成 3 条草稿 → 确认发布 → 页面显示待审核/已发布、公开检索命中新知识块；游客端生成路线/选择/最近路线恢复、按路线定位并显示最近定位、文本对话收到回答、`/voice/answer` 返回 `audio/*`、ASR 接口接收 WAV 返回文本；无 console/page error |
| 冒烟截图 | `docs/phase3/phase3-admin-imports.png`、`phase3-visitor-route.png`、`phase3-visitor-locate.png`、`phase3-visitor-chat.png` |
| 未在本轮验证 | PostgreSQL 真实库执行 `0003` 迁移/回滚（需 `VV_TEST_PG_URL` 或 Docker PG）；真实 F5 worker 与豆包凭证的语音合成人工校验；目标 Android 真机完整语音链路；真实大模型对真实样例的抽取质量抽检 |

验证备注：

- 浏览器冒烟脚本只替身 LLM/ASR/TTS 三个外部依赖，页面、HTTP 路由、SQLite、后台 worker、发布事务与向量化均为真实实现；复跑步骤见 [acceptance.md](../phase3/acceptance.md) 第 0 节与 `backend/scripts/phase3_smoke_server.py` 文件头。
- 本机 `pip install pypdf` 因网络较慢在后台运行并超时过一次，最终已安装 `pypdf 7.4.2` 到 `.venv`，遗留的 `backend/pip-*` 临时目录已清理。
- PostgreSQL 专属测试与迁移演练需可用的 Docker/PostgreSQL；本次仅执行 SQLite 回归。迁移按 `ADD COLUMN/TABLE/INDEX IF NOT EXISTS` 增量幂等编写。

## 5. 已知风险与缓解

| 风险 | 缓解 |
| --- | --- |
| LLM 未配置时导入任务会在生成草稿阶段失败 | 任务 `failed` 并保存可读原因；`/api/admin/imports/meta` 提前显示模型状态；配置模型后可 `retry` |
| LLM 输出不合格/部分段失败 | 每段独立解析，部分失败保留已成功草稿并在 `meta.segment_errors` 标出；全部失败才置任务失败 |
| PDF 文本层抽取依赖 `pypdf`，扫描件/加密 PDF 不支持 | 上传/解析阶段明确拒绝并提示；首版不提供 OCR（路线图范围外） |
| 大文件/长文档超出模型上下文 | `imports.max_chars/segment_chars/max_segments` 限长并在 meta 标记截断/分段数；可重试 |
| F5 并发不足或显存打爆 | 默认 `f5_max_concurrent=1`、等待上限 30 秒，超时返回 503「语音合成正忙」；豆包/F5 读取超时与瞬时重试可配置 |
| 发布中途失败留下半截数据 | 整个发布在单个数据库事务中执行，任一错误整体回滚；HTTP 返回可读错误；前端提示 |
| 重复上传/重试导致重复资料 | 同一景区同 SHA-256 的未失败任务直接复用；发布时按知识块内容、景点同名只补空字段、演出 `(attraction_id, show_time, note)` 去重；重复发布返回 `already_published` |
| 导入 worker 为进程内线程 | 适用于当前单进程 uvicorn；多实例/多 worker 部署需后续外置队列（路线图远期项），当前启动时会重排中断任务 |
| 第二阶段基线已在 PR #11 合并（含 `test_phase2_guide` 等小修） | 本分支从 `origin/main`（`025a5a0`）创建，只应用第三阶段增量（44 个文件）；已在其上复跑全部后端/前端测试与浏览器冒烟；`schema.d.ts` 由 118 条路径重新生成 |
| 回答语音截断了过长文本 | 响应头 `X-VistaVoice-Truncated` 标记；聊天文字仍完整展示；需要更长语音可调整 `voice.max_answer_chars` |
| 未执行 PostgreSQL `0003` 实测 | 迁移为增量幂等 SQL；合并前按 [data-model.md](../phase3/data-model.md) 在测试 PG 库执行 `upgrade head → downgrade 0002 → upgrade head` 验证 |

## 6. 部署 / 升级步骤

1. 备份数据库（PostgreSQL `pg_dump` 或复制 `backend/data/xiaojuan.db`）与 `VV_UPLOAD_DIR`。
2. 更新代码，安装新依赖：`cd backend; ..\.venv\Scripts\python.exe -m pip install -r requirements.txt`（新增 `pypdf`）。
3. PostgreSQL：`..\.venv\Scripts\python.exe -m alembic upgrade head`（启动 `uvicorn app.main:app` 时 `init_db()` 也会自动 upgrade）；SQLite：启动后端自动补列/建表。
4. 重新构建前端（`cd frontend; npm run build`）；如需更新 API 类型执行 `npm run generate:api`。
5. 按需调整 `backend/config.yaml` 的 `voice.*` 与 `imports.*`；确保 `VV_UPLOAD_DIR/imports/` 可写；确认游客端可访问的服务器地址（沿用前两阶段）。
6. 启动后端，检查 `GET /health`（版本 0.4.0）；确认管理端出现「资料导入」页、游客端「路线规划/探索景点/智能对话」可用。
7. 手工验证：登录游客提问并播放语音/观察口型；上传一份资料等待草稿并发布，确认游客检索/路线能看到新内容；若使用 PostgreSQL 执行一次迁移回滚演练。

## 7. 回滚方案

- 代码回滚：回退本 CR 涉及的第三阶段提交即可；前两阶段代码不读取第三阶段新增列/表，最坏情况保留新增列/表仍可运行。
- PostgreSQL：`cd backend; ..\.venv\Scripts\python.exe -m alembic downgrade 0002_phase2_guide`（会删除 `import_draft/import_task/locate_log` 与 `route_plan` 新增列，先确认已备份）；或从变更前 `pg_dump` 恢复。
- SQLite：使用变更前复制的 `xiaojuan.db` 恢复；或保留新增列/表让旧代码继续运行；如需物理清理，删除三张新表并删除 `route_plan` 两列（SQLite 3.35+ 支持 `ALTER TABLE DROP COLUMN`）。
- 文件和已发布数据：`VV_UPLOAD_DIR/imports/` 下原始资料不会随数据库回滚自动删除，可按需手工清理；已发布写入的知识文档/知识块/景点/演出需按 `import_task.knowledge_doc_id` 与 `import_draft.published_ref` 通过知识库/景点管理下线或按备份恢复。
- 配置回滚：`config.yaml` 新增的 `voice.*`/`imports.*` 有代码默认值，旧配置不写这些键也可运行（但旧代码不识别新键，回退时可直接恢复旧文件）。

## 8. 不在本次范围

- 第四阶段：离线缓存与弱网、两端打包（Android APK、Windows 管理端安装包）、本机/局域网与生产 Docker/HTTPS 部署、端到端发布文档与 CI；
- 地图/GPS/经纬度/定位权限、地图 SDK；iOS；自定义 Live2D/3D 形象；扫描 PDF OCR；旧版 `.doc/.xls`；
- 流式/全双工语音（WebSocket）、打断、VAD；本机识别/合成（客户端保持不做本地 ASR/TTS/LLM）；
- 真实 Android 真机语音链路复验、真实 F5/豆包人工验证、真实 LLM 对 `backend/seed/` 样例的抽取质量评估。

## 9. 评审检查清单

- [ ] 确认第三阶段范围（第 15–21 项）与 [feature-roadmap.md](../feature-roadmap.md) 一致，且不混入第四阶段改动；
- [ ] 审核 `route_plan` 新增列与 `locate_log/import_task/import_draft` 表结构、索引及 Alembic `0003` 可回滚；
- [ ] 审核路线/定位的账号与设备归属隔离：匿名按设备找回，登录按账号跨设备找回，不泄露他人记录；
- [ ] 审核 ASR 格式魔数校验、20MiB/30s 限制、仅游客登录可调用及可读错误；
- [ ] 审核回答语音使用游客当前声线、景区可用范围校验、文本截断响应头、超时/重试/F5 队列与错误码；
- [ ] 审核资料导入上传即拒绝规则（旧格式/扫描 PDF/行为 Excel/损坏文件）不会产生脏任务或脏草稿；
- [ ] 审核草稿校验规则、含错误草稿的发布阻断、发布事务回滚与幂等（重复上传/重试/重复发布不产生重复资料）；
- [ ] 审核管理端 `imports` 角色权限（读 viewer+、写 operator+）与前端权限配置；
- [ ] 复跑 SQLite 后端测试、前端 typecheck/test/build，并在 PostgreSQL 测试库执行 `0003` upgrade/downgrade 演练；
- [ ] 按 [acceptance.md](../phase3/acceptance.md) 复跑浏览器冒烟，确认截图与当前界面一致；
- [ ] 人工复验真实 F5/豆包语音合成与目标 Android 真机按键说话→播放/口型链路，并补记录；
- [ ] 确认公开 OpenAPI（`docs/phase3/openapi.json`，118 条路径）与 `frontend/src/api/schema.d.ts` 生成结果一致；
- [x] 本 CR 分支从包含第二阶段的 `main` 创建，仅包含第三阶段改动（第二阶段已由 PR #11 合并）。
