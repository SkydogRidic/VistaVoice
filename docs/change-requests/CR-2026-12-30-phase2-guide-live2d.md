# 变更请求：完成第二阶段景区素材、我的导游、Live2D 与文本对话

| 项目 | 内容 |
| --- | --- |
| 变更编号 | CR-2026-12-30-001 |
| 提出日期 | 2026-12-30 |
| 状态 | 待评审 |
| 变更类型 | 功能开发、数据模型与迁移、接口契约、管理端/游客端页面、测试与文档 |
| 分支 | `feat/phase2-guide-live2d` |
| PR 标题 | `feat: 完成第二阶段景区素材、我的导游、Live2D 与文本对话` |
| 变更基线 | `main` @ `c0b40eb` |
| 关联路线图 | [feature-roadmap.md](../feature-roadmap.md) 第二阶段（第 7–14 项） |
| 关联 PR | [#11](https://github.com/SkydogRidic/VistaVoice/pull/11) |

## 1. 背景与目标

第一阶段已完成 PostgreSQL 数据底座、两端 APP 壳、游客账号与匿名试聊额度；但第二阶段所需的景区背景/主题、素材目录管理、景区可用范围与默认组合、游客“我的导游”配置、按账号保存的聊天历史尚未接入，对话仍固定使用 `guide-persona` 技能。

本次变更的目标：

- 管理端可以维护景区背景/主题、4 款官方形象、性格与声线，并为每个景区配置可用范围与默认组合；
- 游客端可以选景区、看到对应背景/主题，在“我的导游”中自由搭配并保存形象/声线/性格，看到所选 Live2D 形象；
- 游客端进行文本 SSE 对话，回答受所选性格与景区默认值影响，登录用户的历史与配置可跨设备恢复；
- 未登录游客仍受每日文字试聊额度限制，匿名配置只存本机、匿名聊天不并入账号历史；
- 保持第一阶段账号、知识库、检索、路线、声音库等既有能力兼容。

## 2. 变更内容

### 2.1 数据模型与迁移

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [backend/app/schema.sql](../../backend/app/schema.sql) | 修改 | `scenic_area` 新增 `background_url`、`theme_color`；新增 `guest_guide_config` 表 |
| [backend/app/db.py](../../backend/app/db.py) | 修改 | SQLite 启动时增量补列：`scenic_area` 两列、`voice_profile.enabled`、`qa_log.guest_user_id/avatar_id/voice_id/persona_id`；新增 `idx_qa_guest_area`；启动时执行预置性格一次性迁移与默认组合修复 |
| [backend/alembic/versions/0002_phase2_guide.py](../../backend/alembic/versions/0002_phase2_guide.py) | 新增 | PostgreSQL 增量迁移：新增列、`guest_guide_config`、索引，可重复执行并可回滚 |
| [backend/app/services/catalog.py](../../backend/app/services/catalog.py) | 修改 | 预置性格增加 `persona-lively`、`persona-scholar`；新景区/seed 景区初始化可用素材；保留旧 `avatar_config`/`skill_setting` 映射 |
| [backend/app/services/guide.py](../../backend/app/services/guide.py) | 新增 | 目录、景区可用范围、默认组合校验与自动修复、游客配置、性格提示词叠加 |
| [backend/app/services/areas.py](../../backend/app/services/areas.py) | 新增 | 景区信息编辑、主题色校验、背景图魔数校验与本地存储/清理 |

数据权限与归属：

- `guest_guide_config` 主键 `(guest_user_id, area_id)`，按账号 + 景区保存；
- `qa_log.guest_user_id` 仅登录游客问答写入，匿名记录保持 `NULL`；
- `qa_log` 同时记录该轮的 `avatar_id/voice_id/persona_id`；
- `voice_profile.enabled` 控制声线是否对游客可选，默认启用。

### 2.2 后端接口与能力

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [backend/app/routers/admin_guide.py](../../backend/app/routers/admin_guide.py) | 新增 | 管理端：景区编辑与背景上传/删除；形象目录启停/排序/元数据；性格 CRUD；景区可用范围与默认组合;声线启停 |
| [backend/app/routers/guide_public.py](../../backend/app/routers/guide_public.py) | 新增 | 游客端：`guide-options`、`guide-config` 读写、声线试听 `voice/sample`、账号聊天历史列表/详情/删除 |
| [backend/app/routers/public.py](../../backend/app/routers/public.py) | 修改 | `/areas` 返回背景/主题；`/ask`、`/ask/stream` 接收并校验 `persona_id/avatar_id/voice_id`；返回 `guide`；问答写入账号归属与所选搭配；旧 `/sessions` 仅返回匿名记录 |
| [backend/app/services/chat.py](../../backend/app/services/chat.py) | 修改 | `stream_chat`/`session_turns` 支持服务端性格提示词与按账号过滤 |
| [backend/app/services/llm.py](../../backend/app/services/llm.py) | 修改 | `generate_answer` 支持传入已解析的性格提示词 |
| [backend/app/services/voice.py](../../backend/app/services/voice.py) | 修改 | 声线启停、用途字段、供应商分发；`voice_for_runtime` 过滤停用声线 |
| [backend/app/services/tts_providers.py](../../backend/app/services/tts_providers.py) | 新增 | TTS Provider 抽象：F5 本机测试与豆包对外/手动验证 |
| [backend/app/routers/admin.py](../../backend/app/routers/admin.py) | 修改 | 新建景区初始化素材；删除景区清理游客配置与背景目录 |
| [backend/app/routers/ops.py](../../backend/app/routers/ops.py) | 修改 | 删除声线后清理景区可用范围并修复默认组合 |
| [backend/app/services/persona.py](../../backend/app/services/persona.py) | 修改 | `scenes` 返回背景/主题与生效 `guide` |
| [backend/app/main.py](../../backend/app/main.py) | 修改 | 挂载 `/media` 静态媒体并添加缓存头；注册新增路由 |
| [backend/scripts/export_openapi.py](../../backend/scripts/export_openapi.py) | 修改 | 当前契约导出到 `docs/phase2/openapi.json`（第一阶段基线保留） |

新增/变更接口摘要：

- 管理端：`PATCH /api/admin/areas/{id}`、`POST/DELETE /api/admin/areas/{id}/background`、
  `GET /api/admin/avatar-catalog`、`PATCH /api/admin/avatar-catalog/{id}`、
  `GET/POST /api/admin/personas`、`PATCH/DELETE /api/admin/personas/{id}`、
  `GET/PUT /api/admin/areas/{id}/materials`、`PATCH /api/admin/voices/{id}`。
- 游客端：`GET /api/public/areas/{id}/guide-options`、
  `GET/PUT /api/public/areas/{id}/guide-config`、`POST /api/public/voice/sample`、
  `GET /api/public/chat/history`、`GET/DELETE /api/public/chat/history/{session_id}`。
- 兼容规则：第一阶段 `POST /api/public/voice/preview` 保持原返回；`/api/public/sessions/{id}`
  保留但只返回匿名记录；`/api/public/ask/stream` 的 `meta` 事件仍为 `{qa_id, session_id}`。

### 2.3 管理端前端

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/admin/Scenic.tsx](../../frontend/src/admin/Scenic.tsx) | 新增 | “景区与素材”页：景区信息、主题色、背景上传/删除/预览；形象目录；性格目录；景区可用范围与默认组合 |
| [frontend/src/admin/AdminLayout.tsx](../../frontend/src/admin/AdminLayout.tsx)、[frontend/src/App.tsx](../../frontend/src/App.tsx)、[frontend/src/auth/AuthContext.tsx](../../frontend/src/auth/AuthContext.tsx) | 修改 | 增加 `/admin/scenic` 路由、导航与角色权限 |
| [frontend/src/admin/Voices.tsx](../../frontend/src/admin/Voices.tsx) | 修改 | 声线启停按钮与“本机测试/对外手动验证”用途标识 |

### 2.4 游客端前端

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/visitor/Guide.tsx](../../frontend/src/visitor/Guide.tsx) | 新增 | “我的导游”页：形象卡片/舞台预览、声线试听、性格卡片、保存；匿名本机保存，登录保存到账号 |
| [frontend/src/visitor/guideStorage.ts](../../frontend/src/visitor/guideStorage.ts) | 新增 | 匿名选择按景区写入 `localStorage`；目录失效项回退默认；登录后同步辅助 |
| [frontend/src/visitor/VisitorShell.tsx](../../frontend/src/visitor/VisitorShell.tsx)、[VisitorContext.tsx](../../frontend/src/visitor/VisitorContext.tsx) | 修改 | 拉取导游选项/账号配置；匿名读取本机、登录后自动同步；景区背景/主题 CSS 变量应用 |
| [frontend/src/visitor/Chat.tsx](../../frontend/src/visitor/Chat.tsx) | 修改 | 请求携带所选性格；按账号自动恢复历史/历史弹窗/删除；欢迎语随所选导游与性格变化；无可用旧声线时不自动请求 TTS |
| [frontend/src/visitor/Welcome.tsx](../../frontend/src/visitor/Welcome.tsx)、[Me.tsx](../../frontend/src/visitor/Me.tsx) | 修改 | 首页使用所选形象/性格，首页与“我的”页提供我的导游入口 |
| [frontend/src/lib/theme.ts](../../frontend/src/lib/theme.ts) | 修改 | 景区背景/主题色转换为 CSS 变量 |
| [frontend/src/avatar/DigitalHumanStage.tsx](../../frontend/src/avatar/DigitalHumanStage.tsx)、[live2d.ts](../../frontend/src/avatar/live2d.ts)、[registry.ts](../../frontend/src/avatar/registry.ts)、[types.ts](../../frontend/src/avatar/types.ts) | 修改 | 使用目录模型/预览地址；低端机降帧降分辨率；WebGL 不可用或加载失败回退静态形象；后台暂停绘制、恢复继续 |
| [frontend/src/api/http.ts](../../frontend/src/api/http.ts)、[types.ts](../../frontend/src/api/types.ts)、[endpoints.ts](../../frontend/src/api/endpoints.ts) | 修改 | 媒体地址解析、第二阶段类型与 API 方法 |
| [frontend/src/visitor.css](../../frontend/src/visitor.css) | 修改 | 我的导游、历史弹窗、静态降级等样式 |

### 2.5 契约、文档与测试

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [docs/phase2/contracts.md](../phase2/contracts.md) | 新增 | 第二阶段接口契约补充（103 条路径） |
| [docs/phase2/data-model.md](../phase2/data-model.md) | 新增 | 数据模型、默认组合维护规则、迁移/备份/回滚说明 |
| [docs/phase2/acceptance.md](../phase2/acceptance.md) | 新增 | 自动化结果与第 7–14 项验收清单 |
| [docs/phase2/android-test-report.md](../phase2/android-test-report.md) 与 4 张截图 | 新增 | HONOR 70 真机验证记录与截图 |
| [docs/phase2/openapi.json](../phase2/openapi.json) | 新增 | 第二阶段 OpenAPI（103 条路径） |
| [frontend/src/api/schema.d.ts](../../frontend/src/api/schema.d.ts) | 修改 | 由第二阶段 OpenAPI 生成（当前工作区另有阶段三增量，提交时需按阶段拆分） |
| [backend/tests/test_phase2_guide.py](../../backend/tests/test_phase2_guide.py) | 新增 | 7 项第二阶段后端测试 |
| [frontend/src/visitor/guideStorage.test.ts](../../frontend/src/visitor/guideStorage.test.ts) | 新增 | 匿名本机选择、失效回退、组合比较单测 |
| [frontend/test/phase2-ui-check.mjs](../../frontend/test/phase2-ui-check.mjs) | 新增 | Playwright/Edge 浏览器 UI 冒烟脚本 |
| [README.md](../../README.md)、[README.zh-CN.md](../../README.zh-CN.md)、[docs/phase1/acceptance.md](../phase1/acceptance.md) | 修改 | 第二阶段说明、OpenAPI 基线/当前导出路径说明 |
| [backend/tests/test_data_layer.py](../../backend/tests/test_data_layer.py)、[test_postgres_integration.py](../../backend/tests/test_postgres_integration.py) | 修改 | 适配新增迁移列/索引与 `system_setting` 一次性迁移标记 |
| [.gitignore](../../.gitignore) | 修改 | 忽略根目录测试临时目录 `xj_test_*/`、`pytest-of-*/` |

## 3. 行为与兼容性影响

- 数据库变更全部为增量：PostgreSQL 由 Alembic `0002_phase2_guide` 执行，SQLite 老库启动时自动补列/建表；不删除或改写第一阶段数据。
- 新增预置性格不覆盖已有后台修改；`migration.phase2_personas` 标记保证仅对已有景区补一次可用性格，后续管理端删除不会被启动种子加回。
- 景区默认组合在素材停用/删除/移出可用范围后自动修复；非法管理端保存返回 422 且整笔回滚。
- 游客已保存组合引用失效素材时逐字段回退默认并回写合法值。
- 既有知识库文档/旧 SQLite/旧接口保持可用；`/api/public/voice/preview` 不改返回类型。
- `/api/public/sessions/{session_id}` 现在只返回匿名问答，避免通过会话 id 读取登录账号的聊天记录；游客登录后使用带 Bearer 的 `/api/public/chat/history*`。
- 外部行为新增：`/media` 静态媒体路由与 1 天缓存头；`VV_PUBLIC_BASE_URL` 会为媒体地址补全绝对前缀。
- 范围控制：未引入地图/GPS、iOS、自定义形象、PDF OCR 等远期功能；未改两端 APP 打包架构。

## 4. 验证记录

| 验证项 | 结果 |
| --- | --- |
| 后端 SQLite 全量测试 | `180 passed, 2 skipped`（2 项 PostgreSQL 专属） |
| 后端 PostgreSQL 16 全量测试 | `182 passed`（测试容器 `vistavoice_test`） |
| Alembic 迁移演练 | `vistavoice` 库 `upgrade head → downgrade 0001_initial_schema → upgrade head` 成功；`alembic_version=0002_phase2_guide`，`guest_guide_config` 与两个索引存在 |
| 前端 | `npm run typecheck` 通过；Vitest 6 个文件 30 项通过；Vite 生产构建通过 |
| 浏览器 UI 冒烟 | `frontend/test/phase2-ui-check.mjs` 通过（管理端景区/背景/主题、形象/性格/可用范围；游客端 Mark + 活泼小伙伴保存与刷新恢复、背景变量、对话与历史恢复；无 console/page error） |
| 旧库迁移演练 | 复制本机演示 SQLite 库到临时库后 `init_db()` 成功，4 款形象、3 条预置性格、既有景区素材完整（原演示库未动） |
| Android 真机 | HONOR 70（FNE-AN00 / Android 14 / WebView 14.0.0.370）安装 debug APK，完成背景/主题、Live2D 切换、注册登录、我的导游保存与重开恢复、F5 声线试听、文本 SSE 问答、账号历史重开恢复、匿名本机选择与登录同步；豆包声线试听 API 返回 `audio/mpeg`。详见 [android-test-report.md](../phase2/android-test-report.md) |
| 环境说明 | PostgreSQL 测试容器由 WSL Ubuntu 内 Docker Engine 29.1.3 + compose 插件启动，仅作为本地测试数据库；项目服务端/Linux 部署与管理端/Windows 架构未改。Windows 端手机初次识别 HDB 驱动缺失，安装官方 Honor Suite 驱动后 ADB 正常 |

## 5. 已知风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 手机/Windows HDB 驱动缺失导致 `adb devices` 为空 | 记录在 Android 验证报告中：使用官方 Honor Suite 提取的 `hn_gohdb.inf`/`hn_usbccgpfilter.inf` 安装并重新授权；不是项目代码依赖 |
| 声线试听依赖本机 F5 worker 或豆包凭据；豆包对过短文本可能返回供应商错误 `No readable text!` | 试听失败返回可读 JSON 错误（如 502），不返回伪造/空音频；前端提示错误；文档记录供应商限制 |
| 回答语音仍走既有 `/voice/audio`（旧形象绑定声线），与“我的导游”所选声线尚未统一 | 第二阶段仅要求声线试听；回答语音合成与语音输入按路线图在第三阶段统一接入所选声线 |
| 低端机降帧/降分辨率与 WebGL 回退仅做逻辑与桌面/真机正常路径验证 | 本轮 HONOR 70 为高性能设备且 WebGL 正常；仍保留静态回退路径，后续在真正低端设备复验 |
| 原开发工作区曾同时存在第三阶段未提交改动（`docs/phase3/`、`0003_phase3_voice_import.py`、`admin_imports.py` 等） | 本 PR 已按阶段拆分，仅包含第二阶段文件与 `schema.d.ts`/`endpoints.ts`/`types.ts` 的第二阶段增量；第三阶段改动另行提交 |
| SQLite 老库后台手工修改的可用范围可能与新迁移一次性补性格预期不一致 | 只在 marker 不存在时补一次；后续以管理端数据为准，默认组合每次启动/变更后自动修复合法性 |

## 6. 部署/升级步骤

1. 备份数据库（PostgreSQL `pg_dump` 或 SQLite 复制 `backend/data/xiaojuan.db`）。
2. 更新代码与前端构建；如需安装前端依赖，按现有 README 执行。
3. PostgreSQL：`cd backend; ..\.venv\Scripts\python.exe -m alembic upgrade head`
   （启动 `uvicorn app.main:app` 时 `init_db()` 也会自动执行）；
   SQLite：启动后端即可自动补列/建表。
4. 确保 `VV_PUBLIC_BASE_URL` 指向局域网/HTTPS 地址；上传目录 `VV_UPLOAD_DIR` 需有可写权限，
   媒体通过 `/media/...` 提供。
5. 启动后端；管理端（Windows）进入“景区与素材”配置背景、主题、目录、可用范围和默认组合。
6. 游客端（Android）更新 APK 后连接服务器，进入“我的导游”选择并保存；查看 `/visitor/chat`、`/visitor/guide`。

## 7. 回滚方案

- 代码回滚：回退本 CR 涉及的提交即可回到第一阶段基线；第一阶段代码不读取新增列/表。
- PostgreSQL：`python -m alembic downgrade 0001_initial_schema`（会删除第二阶段列/表，先确认已备份）；
  或从变更前的 `pg_dump` 备份恢复。
- SQLite：使用变更前复制的 `xiaojuan.db` 恢复；或保留新增列/表让旧代码继续运行（旧代码忽略它们）。
- 媒体文件：`VV_UPLOAD_DIR/areas/<area_id>/` 下背景图不会随数据库回滚自动删除，必要时手工清理。
- 预置性格：`persona-lively`/`persona-scholar` 与 `migration.phase2_personas` 标记可随数据库恢复/迁移回滚一并处理；不破坏旧 `guide-persona` 映射。

## 8. 不在本次范围

- 路线与手动定位、服务器端 ASR/TTS 回答语音、语音输入、资料自动导入（第三阶段第 15–21 项，当前工作区已有独立阶段三改动，不在本 CR 范围）；
- 离线缓存、Android 正式 APK 打包、Windows 管理端安装包、生产 Docker/HTTPS 部署（第四阶段）；
- 地图/GPS、iOS、自定义 Live2D/3D 形象、扫描 PDF OCR；
- Android 低端机真实降级复验、正式签名与发布流程。

## 9. 评审检查清单

- [ ] 确认第二阶段范围（第 7–14 项）与 [feature-roadmap.md](../feature-roadmap.md) 一致，且不混入第三/四阶段改动；
- [ ] 审核 `scenic_area`/`voice_profile`/`qa_log` 新增列与 `guest_guide_config` 表约束、索引及 Alembic `0002` 可回滚；
- [ ] 审核管理端素材权限（admin+）、默认组合 422 校验与停用/删除后的自动修复行为；
- [ ] 审核游客端配置归属（账号 + 景区）、匿名只存本机、登录同步规则；
- [ ] 审核公开接口不泄露性格 `system_prompt`、声线样本/供应商密钥；
- [ ] 审核聊天历史只对所属账号可见、匿名记录不并入账号、旧 `/sessions` 不暴露登录记录；
- [ ] 复跑 SQLite/PostgreSQL 后端测试、前端测试/构建、浏览器冒烟脚本；
- [ ] 复验 Android 真机安装、登录、导游配置、F5 试听、文本对话与历史恢复；
- [ ] 确认文档、OpenAPI（`docs/phase2/openapi.json`）与 `schema.d.ts` 的生成结果一致，并在拆分阶段三提交后更新当前契约文件。
