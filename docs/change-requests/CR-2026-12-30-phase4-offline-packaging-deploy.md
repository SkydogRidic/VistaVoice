# 变更请求：完成第四阶段离线弱网、桌面适配、打包部署与首版验收

| 项目 | 内容 |
| --- | --- |
| 变更编号 | CR-2026-12-30-003 |
| 提出日期 | 2026-12-30 |
| 状态 | 已提交评审 |
| 变更类型 | 功能开发、打包与部署配置、CI、测试与文档（无数据库/HTTP 接口破坏性变更） |
| 分支 | `feat/phase4-offline-packaging-deploy` |
| PR 标题 | `feat: 完成第四阶段离线、桌面打包、Docker/HTTPS 部署与首版验收` |
| 变更基线 | `origin/main` @ `96351c0`（已包含第三阶段 PR #12） |
| 关联 PR | [#13](https://github.com/SkydogRidic/VistaVoice/pull/13)（已合并）；真机联调记录与 Windows 安装器 perMachine 修复见 [#14](https://github.com/SkydogRidic/VistaVoice/pull/14)（已合并）；Android 首开引导/启动页/缓存/入口修复见 [#16](https://github.com/SkydogRidic/VistaVoice/pull/16)（已合并）；桌面画廊/浅色管理端/山水小娟见 [#15](https://github.com/SkydogRidic/VistaVoice/pull/15)（已合并，冲突在 main 解决） |
| 关联路线图 | [feature-roadmap.md](../feature-roadmap.md) 第四阶段（第 22–27 项） |

## 1. 背景与目标

前三阶段已完成账号与远程壳、景区素材/我的导游/Live2D/文本对话、路线与手动定位、服务器端语音与资料自动导入；
第四阶段补齐首版交付所需的最后一段（路线图第 22–27 项）：

- 游客端在线优先的离线缓存（已缓存景区/目录/导游配置/景点资料/背景可看），AI 对话、语音、账号等实时动作明确提示“需要联网”并支持重试，不偷偷调用本地模型；
- 管理端在 Tauri Windows 安装包中保持原有功能，适配 100%–150% DPI 与最小窗口，服务器不可达有可读提示并可恢复；
- 产出可安装的 Android debug/release APK 与 Windows NSIS 安装包，图标/启动页/版本/权限收口，debug 允许局域网 HTTP、release 要求 HTTPS；
- 提供本机/局域网一键启动与 Linux 生产 Docker Compose（PostgreSQL、一次性迁移、API、独立导入 worker、nginx 同源 web、可选 Caddy HTTPS），带备份/恢复与迁移到云服务器的步骤；
- 建立 CI（后端测试、前端类型/测试/构建、两端打包检查、Docker 构建检查），补齐端到端验收清单与发布/安装/部署/回滚文档。

## 2. 变更内容

### 2.1 离线与弱网（第 22 项）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/lib/netState.ts](../../frontend/src/lib/netState.ts) | 新增 | 全局网络状态 `{online,lastOnlineAt,lastOfflineAt,epoch}`、浏览器 online/offline 监听、`markNetworkSuccess/Failure`、`useNetworkState`、统一可读网络错误文案 |
| [frontend/src/lib/offline.ts](../../frontend/src/lib/offline.ts) | 新增 | localStorage 结构化缓存（`vv.cache.v1.*`，schema/savedAt、120 条上限、配额淘汰）、`cachedGet` 在线优先回退、Cache Storage 背景图预缓存与 `useCachedMediaUrl`（blob URL）、缓存统计/清除/React 钩子 |
| [frontend/src/api/http.ts](../../frontend/src/api/http.ts) | 修改 | fetch 网络失败转 `ApiError(0, 需要联网…)` 并标记离线；收到 HTTP 响应标记在线；`VITE_API_BASE=/`/`same-origin` 同源部署支持 |
| [frontend/src/api/sse.ts](../../frontend/src/api/sse.ts) | 修改 | SSE 请求失败同上，离线/服务器不可达不返回假回答 |
| [frontend/src/api/endpoints.ts](../../frontend/src/api/endpoints.ts) | 修改 | 公共只读 GET（scenes/areas/attractions/attraction/chunk/guideOptions）走缓存；账号导游配置按游客 id 缓存并在保存后更新 |
| [frontend/src/lib/hooks.ts](../../frontend/src/lib/hooks.ts) | 修改 | `useApi` 依赖网络 `epoch`，离线恢复后自动重新拉取 |
| [frontend/src/visitor/VisitorShell.tsx](../../frontend/src/visitor/VisitorShell.tsx) | 修改 | 离线横幅 + 重试连接；已缓存背景用 blob URL 渲染；登录态刷新/保存的离线守卫 |
| [frontend/src/visitor/Chat.tsx](../../frontend/src/visitor/Chat.tsx)、[Guide.tsx](../../frontend/src/visitor/Guide.tsx)、[RoutePlan.tsx](../../frontend/src/visitor/RoutePlan.tsx) | 修改 | 断网时 AI 对话/语音提问/声线试听/讲解播放提示需要联网，保留输入/文字 |
| [frontend/src/visitor/Me.tsx](../../frontend/src/visitor/Me.tsx) | 修改 | 新增「离线缓存」卡片：条目/图片统计、最近更新时间、清除按钮与说明 |
| [frontend/src/auth/VisitorAuthContext.tsx](../../frontend/src/auth/VisitorAuthContext.tsx) | 修改 | 启动 `/auth/guest/me` 遇网络错误保留本机登录态，仅服务器明确拒绝时清除 |
| [frontend/src/visitor.css](../../frontend/src/visitor.css) | 修改 | 离线横幅样式（含聊天页高度自适应） |

### 2.2 管理端桌面适配与弱网（第 23 项）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/styles.css](../../frontend/src/styles.css) | 修改 | 1120/940 宽与 700 高断点；侧栏收窄、间距收紧、最小 880×560 可用；管理端弱网横幅样式 |
| [frontend/src/admin/AdminLayout.tsx](../../frontend/src/admin/AdminLayout.tsx) | 修改 | 服务器不可达横幅（保留会话）+ 重试连接并重新加载 |
| [frontend/src/auth/AuthContext.tsx](../../frontend/src/auth/AuthContext.tsx) | 修改 | `/admin/me` 网络不可达时保留会话，仅令牌被拒绝时退出 |
| [apps/desktop/src-tauri/tauri.conf.json](../../apps/desktop/src-tauri/tauri.conf.json)、[Cargo.toml](../../apps/desktop/src-tauri/Cargo.toml) | 修改 | 版本 1.0.0、最小窗口 880×560、居中、NSIS perMachine（UAC 提权）/简体中文/内嵌 WebView2 Bootstrapper、发布者/版权信息 |
| [apps/desktop/scripts/build-desktop.ps1](../../apps/desktop/scripts/build-desktop.ps1)、[package.json](../../apps/desktop/package.json) | 新增/修改 | 一键 NSIS 构建、处理系统 TEMP 不可写、cargo 定位、复制到 `release/` |

### 2.3 Android 打包（第 24 项）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [apps/mobile/scripts/generate_assets.py](../../apps/mobile/scripts/generate_assets.py) | 新增 | 生成品牌自适应/旧版/圆形图标与 11 个启动页尺寸 |
| `apps/mobile/android/app/src/main/res/mipmap-*/`、`drawable*/splash.png` | 修改 | 由上述脚本生成的品牌资源（覆盖 Capacitor 默认图标） |
| [res/values/colors.xml](../../apps/mobile/android/app/src/main/res/values/colors.xml)、`ic_launcher_background.xml`、`styles.xml` | 修改 | 品牌主题色、启动页底色/前景图/启动后主题 |
| [app/build.gradle](../../apps/mobile/android/app/build.gradle) | 修改 | versionName 1.0.0；可选读取 `android/keystore.properties` 配置 release 签名；未配置时产出未签名包 |
| [app/src/release/res/xml/network_security_config.xml](../../apps/mobile/android/app/src/release/res/xml/network_security_config.xml) | 新增 | release 禁止明文 HTTP；debug 仍允许局域网 HTTP |
| [scripts/build-android.ps1](../../apps/mobile/scripts/build-android.ps1)、[init-release-keystore.ps1](../../apps/mobile/scripts/init-release-keystore.ps1)、[package.json](../../apps/mobile/package.json) | 新增/修改 | 自动定位 SDK/JDK、`TEMP` 改用项目内目录、前端构建 → cap sync → gradle → 复制 APK 到 `release/`；本机密钥生成脚本 |
| [.gitignore](../../.gitignore) | 修改 | 忽略 android keystore/properties、local.properties、`release/`、部署 `.env` 与模型目录 |
| [download-avatar-models.sh](../../download-avatar-models.sh) | 新增 | Linux/macOS 下载 Live2D 官方示例模型（与 Windows ps1 对应） |

### 2.4 Windows 安装包（第 25 项）

见 2.2（Tauri 配置、构建脚本、版本 1.0.0）。安装包不包含服务端/数据库/模型；不启用 updater；NSIS 内嵌 WebView2 Bootstrapper。

### 2.4.1 2026-12-31 用户反馈的手机端修复

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [frontend/src/visitor/VisitorSetup.tsx](../../frontend/src/visitor/VisitorSetup.tsx) | 新增 | 原生 APP 首次启动配置页：景区选择 + 形象/声线/性格 + Live2D 预览 + 「完成配置，进入<景区>」 |
| [frontend/src/visitor/onboarding.ts](../../frontend/src/visitor/onboarding.ts)、[onboarding.test.ts](../../frontend/src/visitor/onboarding.test.ts) | 新增 | `vv.visitor.onboarded` / `vv.scene.selected` 持久化与 4 项单测 |
| [frontend/src/App.tsx](../../frontend/src/App.tsx)、[VisitorContext.tsx](../../frontend/src/visitor/VisitorContext.tsx)、[VisitorShell.tsx](../../frontend/src/visitor/VisitorShell.tsx) | 修改 | 原生首开路由到 `/visitor/setup`；未完成前不能绕过；记住上次景区；`applyGuide` 返回成功状态供首开页判断 |
| [frontend/src/visitor/Welcome.tsx](../../frontend/src/visitor/Welcome.tsx)、[Me.tsx](../../frontend/src/visitor/Me.tsx)、[visitor.css](../../frontend/src/visitor.css) | 修改 | 首页移除「我的导游」按钮；「我的」页入口改为「配置导游形象 / 声线 / 性格」；清除离线缓存在线时自动重载刷新场景与背景 |
| [apps/mobile/scripts/generate_assets.py](../../apps/mobile/scripts/generate_assets.py)、`res/drawable-nodpi/splash_logo.png`、[styles.xml](../../apps/mobile/android/app/src/main/res/values/styles.xml) | 修改 | Android 12+ 启动页改用带绿色底的完整 `splash_logo`（修复米白 V 在米白底上不可见） |

### 2.4.2 2026-12-31 晚：合并 PR15 与启动规则调整

- 合并 PR15（`feat/desktop-guide-admin-light`，fork PR）：保留 PR15 的桌面景区画廊 `/`（Portal）、
  `/scene/:sceneId`、`/xiaojuan` 预览、管理端浅色改版（styles.css 与 8 个 admin 页面）、山水小娟 Live2D
  资产与 `xiaojuan.ts`、`GuidePicker` 桌面讲解员选择、本机/景区原声试听；同时保留第二至第四阶段的
  服务器导游配置、`/voice/answer` 回答语音、离线缓存、弱网守卫、聊天历史和首开配置页。
  PR15 新增的 `frontend/src/visitor/guide.ts` 重命名为 `portalGuide.ts`（context 字段 `portalGuide`），
  避免与现有 `Guide.tsx` 在 Windows 大小写不敏感下冲突；`DigitalHumanStage` 仍通过 `guide` prop 接收 PR15 的 Guide。
- 启动规则按用户新要求调整：`App.tsx` 的 `RootEntry` 依据 `VisitorAuthContext` 的登录态决定入口——
  **未登录每次启动都进入 `/visitor/setup`**（即使本机 `vv.visitor.onboarded=1`），**已登录直接进入**
  `/visitor/welcome` 并沿用上次景区。配置页新增「登录 / 注册」入口，登录成功后直接进入景区。
  `onboarding.ts` 新增 `nativeStartRoute(hasUser)`；`VisitorShell` 守卫仅针对未登录且未完成本次配置。
- 验证：`npm run typecheck`、`npm test`（8 文件 45 项）、`npm run build` 通过；
  `node test/portal-guide-check.mjs`（PR15 桌面画廊/讲解员/对话/路线）通过；
  新增 `frontend/test/native-start-check.mjs`（Playwright 注入 `Capacitor.isNativePlatform=true`）验证
  未登录即使 onboarded=1 仍进入 `/visitor/setup`、已登录进入 `/visitor/welcome`。
  真机在此时已断开 ADB，因此启动规则以原生壳模拟验证；APK/安装包已用合并后的前端与资源重建。

### 2.5 部署与后台（第 26 项）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [backend/app/config.py](../../backend/app/config.py) | 修改 | 环境变量覆盖 `VV_IMPORT_WORKER`/`VV_IMPORTS_WORKER_ENABLED`、`VV_VOICE_PROVIDER`、`VV_ASR_ENABLED`、`VV_ASR_MODEL_PATH` |
| [backend/app/services/llm.py](../../backend/app/services/llm.py) | 修改 | `VV_LLM_API_KEY` 密钥别名、`VV_LLM_API_BASE`/`VV_LLM_MODEL` 覆盖；`XJ_LLM_API_KEY` 与提示文案保持兼容 |
| [backend/app/worker.py](../../backend/app/worker.py) | 新增 | 独立资料导入 worker（`python -m app.worker`）：重排中断任务、轮询 `run_pending`、SIGINT/SIGTERM 优雅退出 |
| [backend/app/main.py](../../backend/app/main.py)、[scripts/export_openapi.py](../../backend/scripts/export_openapi.py) | 修改 | API 版本 0.5.0；OpenAPI 导出到 `docs/phase4/openapi.json` |
| [deploy/prod/backend.Dockerfile](../../deploy/prod/backend.Dockerfile)、[frontend.Dockerfile](../../deploy/prod/frontend.Dockerfile) | 新增 | 后端多依赖镜像（可选 APT/PIP 镜像参数）；前端 Node 构建 → nginx；前端生产构建使用 `VITE_API_BASE=/` |
| [deploy/prod/docker-compose.yml](../../deploy/prod/docker-compose.yml)、[nginx.conf](../../deploy/prod/nginx.conf)、[Caddyfile](../../deploy/prod/Caddyfile) | 新增 | `db → migrate → api + worker → web`，可选 `caddy`（`--profile https`）；SSE 关闭代理缓冲；生产 API 不直接暴露端口 |
| [deploy/prod/.env.example](../../deploy/prod/.env.example)、[models/.gitkeep](../../deploy/prod/models/.gitkeep) | 新增 | 密钥/域名/LLM/豆包/ASR/可选镜像变量模板与模型放置说明 |
| [deploy/prod/scripts/backup.sh](../../deploy/prod/scripts/backup.sh)、[restore.sh](../../deploy/prod/scripts/restore.sh) | 新增 | 数据库 + uploads/runtime 卷 + `.env` 备份（保留最近 N 份）与恢复 |
| [deploy/dev/start-lan.ps1](../../deploy/dev/start-lan.ps1) | 新增 | 本机/局域网一键启动：可选 Docker PostgreSQL、自动 `VV_PUBLIC_BASE_URL`、复用 `start-local-test.ps1`（可 `-WithTts`） |
| [.dockerignore](../../.dockerignore) | 新增 | 排除密钥/本地数据/模型/测试/构建产物；保留 `frontend/public/avatar/live2d` 资源 |
| [backend/tests/test_phase4_deploy.py](../../backend/tests/test_phase4_deploy.py) | 新增 | 10 项：环境变量覆盖、LLM 环境别名、worker 轮询委托、Compose 服务/卷/反代/SSE 配置检查 |

### 2.6 API 类型、CI 与文档（第 27 项）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [docs/phase4/openapi.json](../phase4/openapi.json)、[frontend/src/api/schema.d.ts](../../frontend/src/api/schema.d.ts) | 新增/修改 | API 0.5.0，118 条路径（路径/请求/响应结构不变）；`npm run generate:api` 指向 phase4 |
| [.github/workflows/ci.yml](../../.github/workflows/ci.yml) | 新增 | backend / frontend / android / desktop / docker 五个 job 与产物上传 |
| [docs/phase4/offline.md](../phase4/offline.md)、[desktop.md](../phase4/desktop.md)、[packaging.md](../phase4/packaging.md)、[deployment.md](../phase4/deployment.md)、[contracts.md](../phase4/contracts.md)、[acceptance.md](../phase4/acceptance.md)、[e2e-checklist.md](../phase4/e2e-checklist.md) | 新增 | 阶段说明、验收记录与首版端到端清单 |
| [frontend/src/lib/offline.test.ts](../../frontend/src/lib/offline.test.ts) | 新增 | 10 项离线缓存/网络状态单元测试 |
| [frontend/test/phase4-ui-check.mjs](../../frontend/test/phase4-ui-check.mjs) | 新增 | 浏览器冒烟：离线浏览/背景缓存/对话守卫/恢复；管理端 4 视口×6 页无横向溢出与弱网横幅 |
| [README.md](../../README.md)、[README.zh-CN.md](../../README.zh-CN.md) | 修改 | 第四阶段说明、文档入口与构建/部署命令 |
| 截图 | 新增 | `docs/phase4/phase4-admin-dashboard-125.png`、`phase4-admin-imports-150.png` 等；离线截图在 `frontend/test-output/phase4-*.png`（测试产物） |

## 3. 行为与兼容性影响

- **HTTP 接口契约不变**：没有新增/修改路径或字段，仅 `/health` 与 OpenAPI 的版本号升到 0.5.0。数据库无新表/新迁移（head 仍为 `0003_phase3_voice_import`）。
- **客户端离线语义**：公开只读接口在连接失败时回退本地缓存；HTTP 业务错误不吞。离线状态由网络事件/请求结果驱动；恢复后 `useApi` 自动重新拉取。登录态在断网启动时保留（仅明确 401/403 才清除）。
- **后台默认行为不变**：新环境变量未设置时沿用 `config.yaml`；`VV_IMPORT_WORKER=0` 仅在生产 compose 中设置。
- **生产前端同源**：Docker 构建用 `VITE_API_BASE=/`；原生壳构建默认仍为空并要求用户填写远程地址（不写死 127.0.0.1）。
- **Android 网络策略更严格**：debug 仍可局域网 HTTP；release 通过 release 资源覆盖禁止明文，既有仅 HTTP 的部署需要配置 HTTPS 后才能用 release 包。
- **依赖**：Python/Node 运行时依赖未新增（Docker 镜像安装已有 `backend/requirements.txt`）。构建脚本依赖本机 JDK、Android SDK、Rust；CI 对应提供。
- **范围**：未引入地图/GPS/定位权限、iOS、自定义形象、扫描 PDF OCR、旧 `.doc/.xls`、流式语音、自动更新。

## 4. 验证记录

| 验证项 | 结果 |
| --- | --- |
| 后端全量 SQLite 测试 | `199 passed, 2 skipped`（10 项第四阶段部署/worker/Compose 配置测试；2 项 PostgreSQL 专属跳过） |
| 前端静态检查 | `npm run typecheck` 通过 |
| 前端单元测试 | `npm test`：8 个文件 45 项全部通过（新增离线 10 项 + 首开配置/启动路由 5 项） |
| 前端生产构建 | `npm run build` 通过（Vite 大 chunk 提示沿用） |
| OpenAPI/类型 | 导出 `docs/phase4/openapi.json`（118 条路径，version 0.5.0）；`npm run generate:api` 重新生成 `schema.d.ts` |
| 浏览器冒烟（离线+桌面） | `node test/phase4-ui-check.mjs` 通过：断网后横幅/缓存首页/景点详情/背景 blob/对话守卫/恢复；管理端 4 视口×6 页无横向溢出；API 拦截时横幅保留会话并恢复；详见 [acceptance.md](../phase4/acceptance.md) |
| Android debug APK | 构建成功（含 PR15 山水小娟等资源、最新启动规则重建），28.65 MB；`aapt2`：`com.vistavoice.guide` / versionName 1.0.0 / versionCode 1 / targetSdk 37；权限仅 INTERNET/RECORD_AUDIO/MODIFY_AUDIO_SETTINGS（+AndroidX 内部）；debug `cleartextTrafficPermitted=true` |
| Android release APK | 构建成功并签名（V2，本地自签 `CN=VistaVoice`），24.33 MB；`aapt2` 确认最终资源 `cleartextTrafficPermitted=false`；`apksigner verify` 通过 |
| Windows 安装包 | Tauri 2 NSIS 构建成功：`VistaVoice-Admin-1.0.0-release-x64-setup.exe`（25.19 MB，含 PR15 浅色/画廊资源）；首版 `currentUser` 在真实桌面报“无法打开要写入的文件 …\AppData\Local\VistaVoice Admin\vistavoice-admin.exe”（手工复制同路径成功，属 NSIS 低完整性令牌问题），改为 `perMachine`（UAC 提权）重建后由用户确认安装/运行成功 |
| 生产 Docker | `docker compose config`（含 `--profile https`）通过；`build`/`up` 成功，`db healthy → migrate(0001→0003) → api healthy + worker → web`；经 web 健康检查 0.5.0/PostgreSQL、管理员登录、建景区、上传背景并访问 `/media`、公开目录、SSE（meta/search/delta）；Edge 直连 Docker web 完成管理端登录与游客首页背景加载；`backup.sh → restore.sh` 测试栈演练通过。详见 [acceptance.md](../phase4/acceptance.md) 5.2 |
| GitHub Actions CI | PR #13 run `52775991850`（commit `4481a69`）五个 job 全部 success：backend、frontend、android（debug APK artifact）、desktop（NSIS artifact）、docker（config + build api/web） |
| 2026-12-31 真机联调（HONOR 70 / Android 14） | 首次局域网配置（192.168.68.150:8765）、匿名 3 条试聊与第 4 条登录弹窗、注册 `honor70e2e`、我的导游 Hiyori + 活泼小伙伴 + X-Juan 保存、Live2D、豆包试听与回答语音、真实 LLM 问答/引用、强制停止重开恢复登录与历史、切拈花湾用 F5 回答语音、路线生成/播放/最近路线恢复、手动/按路线定位、管理端改主题 `#336699`/背景后手机生效与背景 blob 缓存、真实 LLM 导入 3 条草稿发布后手机问答命中“星海亭 36 米”、账号禁用/启用/重置密码与手机登录、WebView/服务器层离线模拟、录音上传 ASR → 编辑 → 发送。详见 [android-device-test-report.md](../phase4/android-device-test-report.md) |
| 2026-12-31 Windows 桌面人工确认 | 用户确认 perMachine 安装包安装/启动、首次配置服务器、admin 登录、运营总览/景区与素材/资料导入/系统管理页面、服务器地址切换（192.168.68.150 ↔ 127.0.0.1）均成功 |
| 2026-12-31 手机端用户反馈修复 | 启动页绿底完整 logo 可见；清除数据后的首开进入 `/visitor/setup`（景区 + 形象/声线/性格），选拈花湾/Mark/博学考据派完成后进入对应景区，重开直接进该景区且不再显示配置页；切回灵山并清缓存后背景恢复默认 `/art/ling.webp` / `#28594f`；首页移除「我的导游」，入口在「我的」→「配置导游形象 / 声线 / 性格」。详见 [android-device-test-report.md](../phase4/android-device-test-report.md) 第 12 节 |
| 2026-12-31 PR15 合并与新启动规则 | PR15 冲突合并通过（桌面画廊、浅色管理端、山水小娟、GuidePicker）；`portal-guide-check.mjs` 与 `native-start-check.mjs` 通过；未登录每次启动进入景区/导游配置页（含 onboarded=1 场景），已登录直接进入景区。详见报告第 13 节 |
| 未在本轮验证 | Android release 包真实 HTTPS 联网（无公网域名）、手机系统真实飞行模式/断网重开（按用户要求未改手机网络/热点）、低端机降级/屏幕比例矩阵、目标语音句 ASR 准确率；Windows 卸载流程、WebView2 缺失自动安装与真实 150% 缩放的窗口观感；生产 Compose 卷放 faster-whisper 模型的真实 ASR |

## 5. 已知风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 剩余验收缺口（release HTTPS、系统真实断网、低端机、ASR 准确率、卸载/DPI 等） | 2026-12-31 已补完 HONOR 70 真机主路径与 Windows 桌面安装确认，记录见 [android-device-test-report.md](../phase4/android-device-test-report.md)；[e2e-checklist.md](../phase4/e2e-checklist.md) K 节保留未覆盖项清单 |
| Android release 包在仅有 HTTP 服务器的环境不可用 | 文档明确 debug=局域网 HTTP、release=HTTPS；生产 Compose 提供 Caddy HTTPS；Android 设备需信任证书 |
| 离线缓存可能过期/占用配额 | 条目带 `savedAt`、最多 120 条+配额淘汰；「我的」页可查看与清除；离线横幅明确提示为缓存内容；不缓存 AI/语音/写操作 |
| 浏览器预览断网时静态资源/懒加载 chunk 不可用 | 浏览器端只保证已打开页面的 SPA 浏览（文档写明）；Android 前端资源随 APK 本地化，无此问题；管理端弱网测试改为已加载页面内刷新 |
| 生产 API 与 worker 共享进程内队列/限流，仅单实例 | Compose 固定单 api/单 worker；多实例/外置队列属于远期项；文档说明 |
| Docker 镜像构建依赖外网（apt/pip/npm/Docker Hub） | Dockerfile/compose 提供 `APT_MIRROR`/`PIP_INDEX_URL`/`NPM_REGISTRY` 构建参数；本机因官方源慢改用清华/ npmmirror 镜像验证；CI 使用官方源 |
| Live2D 模型不在仓库导致镜像/新环境缺少模型 | 文档与 `.dockerignore` 说明构建前执行 `download-avatar-models.ps1` / `.sh`；缺失时前端静态降级不影响其他功能 |
| 管理员默认密码与示例密钥 | 文档要求首次登录改密、生成随机 JWT/数据库密码；`.env`/密钥 gitignore；生产模板用 `:?` 强制填写 DB 密码 |
| NSIS 安装包未做正式代码签名 | 预留 `certificateThumbprint`/`digestAlgorithm`/`timestampUrl` 配置说明；未提供证书前 SmartScreen 可能提示 |
| 入口 API 版本变化可能影响依赖精确版本的客户端 | 仅版本号变化、路径/字段不变；旧文档 OpenAPI 保留；客户端读取类型不依赖 version 字段 |

## 6. 部署 / 升级步骤

1. 备份数据库与上传目录/卷（生产用 `deploy/prod/scripts/backup.sh`）。
2. 更新代码/镜像；安装构建依赖（Android 构建需 JDK 17+、SDK，Windows 安装包需 Rust stable/MSVC），前端 `npm ci`、后端 `pip install -r requirements.txt`。
3. 生产：在 `deploy/prod` 更新 `.env`（域名、`VV_PUBLIC_BASE_URL`、密钥）并执行 `docker compose up -d --build`；`migrate` 自动 `alembic upgrade head`（本阶段无新迁移）；按需 `--profile https`。
4. 本机/局域网：运行 `deploy\dev\start-lan.ps1`（可 `-WithTts`/`-WithPostgres`），确认手机/管理端可使用打印的局域网地址。
5. 重新构建前端并同步 Android（`build-android.ps1`）；如需正式包先备份/生成 release 密钥再 `-Mode release`；重新构建 Windows 安装包（`build-desktop.ps1`）。
6. 验证 `/health`（0.5.0）、管理员登录、游客端离线横幅/缓存、资料导入 worker 日志、Android/Windows 包安装。

## 7. 回滚方案

- 代码：回退本 CR 对应分支提交；本阶段没有数据库结构变更，旧版本可继续使用现有数据库/卷。
- 生产部署：停止新栈，使用上一版本镜像（固定 `VV_VERSION`）启动；如已改动数据，按 `scripts/restore.sh` 恢复备份（会覆盖数据库与 uploads/runtime）。
- 客户端：Android 可重新安装上一版本 APK（同签名才能覆盖）；Windows 安装包可卸载后安装上一版本。
- 配置：新增环境变量均为可选覆盖，回退时移除即可（不会改变原有 config.yaml 默认行为）。
- 离线缓存：回滚到第三阶段前端后 `vv.cache.v1.*`/`vv-media-v1` 不再被读取，可在浏览器/APP 存储中清除。

## 8. 不在本次范围

- 地图/GPS/经纬度/定位权限、地图 SDK；iOS；自定义 Live2D/3D 形象上传；扫描 PDF OCR；旧 `.doc/.xls`；实时流式/全双工语音；自动更新。
- 公网域名证书（Android release HTTPS）、真实系统断网/低端机/ASR 准确率、Windows 卸载与真实 DPI 观感等剩余人工验收（见清单 K 节）。
- 多实例/外置队列/对象存储/CDN/监控告警等远期运维增强。

## 9. 评审检查清单

- [ ] 确认第四阶段范围（第 22–27 项）与路线图一致，未混入远期功能；
- [ ] 审核离线缓存的 key/容量/清除逻辑与账号隔离、网络错误语义及不缓存实时动作的原则；
- [ ] 审核 `cacheGet` 回退只在连接类错误生效，HTTP 业务错误不被缓存吞掉；
- [ ] 审核登录态在断网时保留、只有 401/403 清除的行为；
- [ ] 审核管理端 DPI 断点/最小窗口与弱网横幅；
- [ ] 审核 Android release 明文禁用、签名配置、版本/权限/图标/启动页；
- [ ] 审核 Tauri 配置（版本、最小窗口、NSIS 安装模式、WebView2 Bootstrapper、不含服务端）；
- [ ] 审核生产 Compose（服务/依赖/卷/健康检查/worker 拆分/nginx SSE/可选 HTTPS）；确认 `.env.example` 无真实密钥；
- [ ] 审核环境变量覆盖与 `XJ_LLM_API_KEY` 兼容、worker 入口；
- [ ] 复跑后端 199 项、前端 45 项、构建、浏览器冒烟；
- [x] 在真实 Android 真机（HONOR 70）与真实 Windows 桌面完成端到端联调并更新记录（2026-12-31）；
- [ ] 在域名 HTTPS 环境补做 Android release 包联网验收，并补做清单 K 节剩余项；
- [ ] 确认 OpenAPI（118 路径，0.5.0）与 `schema.d.ts` 一致；
- [ ] 确认 CI 工作流在 GitHub 上首次运行通过。
