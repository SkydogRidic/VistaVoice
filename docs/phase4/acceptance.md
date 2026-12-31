# 第四阶段验收清单与验证记录

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第四阶段（第 22–27 项）。
> 本轮验证环境：Windows 11 + Python 3.12.14（`.venv`）+ Node 24.14.1 / npm + JDK 25（Microsoft OpenJDK）
> + Android SDK platform 37/build-tools 37.0.0 + Rust 1.101（cargo）+ WSL Ubuntu Docker 29.1.3 / Compose 2.40.3。
> 验证日期：2026-12-30 自动化/打包/部署；**2026-12-31 追加 HONOR 70 真机联调与真实 Windows 桌面安装确认**，
> 详见 [android-device-test-report.md](./android-device-test-report.md) 与第 9 节。

## 0. 自动化回归

```powershell
cd backend
..\.venv\Scripts\python.exe -m pytest -q

cd ..\frontend
npm run typecheck
npm test
$env:TEMP = (Resolve-Path ..\.runtime-temp).Path; $env:TMP = $env:TEMP
npm run build
```

结果：

- 后端（SQLite）：**199 passed, 2 skipped**（2 项 PostgreSQL 专属跳过；较第三阶段 +10 项，见
  `backend/tests/test_phase4_deploy.py`：环境变量覆盖、LLM 环境别名/端点覆盖、worker 委托与轮询下限、
  生产 Compose 服务/卷/健康检查/nginx SSE 配置、`.env.example` 不含真实密钥等）。
- 前端：`typecheck` 通过；`npm test` **8 个文件 45 项全部通过**（新增 `src/lib/offline.test.ts` 10 项、
  `src/visitor/onboarding.test.ts` 5 项：
  缓存读写/容量淘汰/清除保留登录态、`cachedGet` 在线刷新与离线回退、HTTP 错误不吞、`api()` 网络失败转
  `ApiError(0)` 并含“需要联网”、401 仍视为可达、online 事件恢复 epoch）。
- 前端生产构建：`npm run build` 通过（Vite 仅提示大 chunk）。
- OpenAPI：`backend/scripts/export_openapi.py` 导出 `docs/phase4/openapi.json`（**118 条路径**，`version=0.5.0`）；
  `frontend` 的 `npm run generate:api` 重新生成 `src/api/schema.d.ts`。
- `python -m py_compile` 对新增 `backend/app/worker.py` 通过；PowerShell 脚本语法解析
  （`build-android.ps1`、`init-release-keystore.ps1`、`build-desktop.ps1`、`start-lan.ps1`）全部通过。

## 1. 离线与弱网（第 22 项）

- [x] 在线成功加载后，景区（`scenes`）、景点列表/详情、导游素材/默认组合、账号导游配置（按游客 id）、
      知识块、背景图（Cache Storage）写入本地，带 `savedAt` 与 schema 版本；
- [x] 连接失败（断网/服务器停机/超时）回退最近缓存；HTTP 4xx/5xx 仍显示服务器原因，不吞错误；
- [x] 离线时顶部横幅说明可看/不可用范围，带「重试连接」；恢复网络自动重新拉取并移除横幅；
- [x] 首页、探索景点、景点详情、我的导游离线可看已缓存内容；景区背景用缓存 `blob:` URL 渲染；
- [x] 离线时发送 AI 对话提示“需要联网才能使用 AI 对话……”，保留输入；语音提问/试听/讲解/再听一遍提示需要联网；
- [x] 匿名保存导游配置仍写本机；登录账号保存配置离线被拦截并提示；断网启动保留登录态（仅 401/403 清除）；
- [x] 「我的 → 离线缓存」显示条目/图片数量、最近更新时间，提供清除按钮；清除不影响登录态/本机头像/匿名临时导游；
- [x] 客户端不调用本地 LLM/ASR/TTS、不缓存 AI/语音/写操作；未引入 Service Worker。
- 实现说明：[offline.md](./offline.md)。
- 自动化：`offline.test.ts` 10 项；浏览器冒烟 `phase4-ui-check.mjs`（见第 7 节）。
- 2026-12-31 真机补充：通过只影响 WebView 的后端 URL 拦截、`offline/online` 事件和停止本机后端验证了离线横幅、
  缓存景点图鉴、背景 blob、AI 对话“需要联网”提示与恢复连接（不改手机系统网络）；真机断网重开 APP 仍未执行。
  记录见 [android-device-test-report.md](./android-device-test-report.md) 第 8 节。

## 2. 管理端回归与桌面适配（第 23 项）

- [x] 管理端原有功能页面在复用的前端中保持可访问：运营总览、知识库、资料导入、景区与素材、数字人、
      声音库、技能与人设、模型设置、数据报告、数据大屏、系统管理（浏览器冒烟覆盖其中 6 个主页面；其余沿用前阶段）；
- [x] 100%（1360×860）、125%（1088×688）、150%（907×573）对应逻辑视口与 880×560 最小窗口下：
      6 个主页面均无页面级横向溢出（`documentElement.scrollWidth - innerWidth` 最大值 **0**），侧栏与顶栏可见；
- [x] 服务器不可达时显示可读横幅、保留登录会话、不跳回登录页；「重试连接」成功后页面重新加载并恢复数据；
- [x] 服务器地址切换入口保留（入口页/登录页/管理端侧栏）；
- [x] 用户于 2026-12-31 在真实 Windows 桌面确认：`perMachine` 安装包（UAC 提权）安装/启动成功，
      首次配置服务器、`admin/admin` 登录、运营总览/景区与素材/资料导入/系统管理可用，侧栏「服务器设置」
      切换到 `http://127.0.0.1:8765` 再切回局域网地址成功。
- [x] 无桌面会话中的 Tauri exe 启动记录：WebView2 初始化返回 `os error 5（拒绝访问）`；因此布局由 Edge 同内核
      等价视口验证，交互由用户在桌面确认。
- 修复记录：第一版 `currentUser` 安装器在真实桌面报“无法打开要写入的文件 `…\AppData\Local\VistaVoice Admin\vistavoice-admin.exe`”
  （手工向同路径复制 exe 成功，属 NSIS 低完整性令牌问题）；改为 `installMode: perMachine` 后由用户确认安装/运行成功。
- 实现说明与截图：[desktop.md](./desktop.md)。

## 3. Android 打包与适配（第 24 项）

- [x] 应用名 `VistaVoice`、包名 `com.vistavoice.guide`、versionName `1.0.0`、versionCode `1`、
      minSdk 26、compile/targetSdk 37；
- [x] 品牌图标（自适应前景/背景/圆形/旧版各密度）与 11 个尺寸启动页已生成并打包，主题色/启动页底色已配置；
- [x] 权限仅 `INTERNET`、`RECORD_AUDIO`、`MODIFY_AUDIO_SETTINGS` 与 AndroidX 内部动态广播权限，无定位/存储/相机权限；
- [x] debug APK 允许明文 HTTP（aapt2：`cleartextTrafficPermitted=true`）；release APK 禁止明文
      （aapt2：release 资源 `cleartextTrafficPermitted=false`）；
- [x] release APK 用本地自签密钥签名，`apksigner verify --print-certs` 通过（V2 Signer，`CN=VistaVoice`）；
- [x] `apps/mobile/scripts/build-android.ps1` 可重复产出并复制到 `release/`；密钥生成脚本与 `.gitignore` 完成；
- [x] 产物：`release/VistaVoice-1.0.0-debug.apk`（28.65 MB，含 PR15 山水小娟资源、启动页/首开修复与新启动规则）、`release/VistaVoice-1.0.0-release.apk`（24.33 MB）。
- 2026-12-31 已真机实测：安装 debug APK 并清数据后的首次配置/局域网连接、匿名试聊 3 条与第 4 条登录引导、
  注册登录、我的导游（Hiyori + 活泼小伙伴 + X-Juan）保存、Live2D 渲染、豆包/F5 试听与回答语音、
  LLM 问答/引用、强制停止重开后的登录与历史恢复、景区切换、路线/定位、ASR 录音上传与编辑发送、
  管理端主题/背景生效、导入发布后检索、账号禁用/启用/重置密码、离线弱网模拟；
  详见 [android-device-test-report.md](./android-device-test-report.md)。仍未验证：release 包真实 HTTPS 联网、
  飞行模式/真实系统断网重开、低端机降级、安全区/屏幕比例矩阵、目标句 ASR 准确率。
- 说明：[packaging.md](./packaging.md)。

## 4. Windows 管理端安装包（第 25 项）

- [x] Tauri 2 NSIS 安装包构建成功：`release/VistaVoice-Admin-1.0.0-release-x64-setup.exe`（25.19 MB，含 PR15 管理端浅色/桌面画廊资源）；
- [x] 版本 1.0.0（`tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 同步）；
- [x] NSIS `perMachine` 按机器安装（UAC 提权到 Program Files；原 `currentUser` 包在本机因安装器低完整性令牌写入 `%LOCALAPPDATA%` 被拒，已修复并重建）、简体中文、内嵌 WebView2 Bootstrapper；窗口默认 1360×860、最小 880×560、居中；
- [x] 安装包不包含 FastAPI/数据库/模型；未启用自动更新；预留 Windows 代码签名配置；
- [x] 安装/首次连接/切换服务器说明：[packaging.md](./packaging.md) 第 2 节、[desktop.md](./desktop.md) 第 4 节。
- 2026-12-31 已由用户在真实 Windows 桌面确认安装/启动、首次连接服务器、管理员登录、主要页面与服务器地址切换；
  卸载流程与系统 DPI 实际观感仍未单独复验。

## 5. 部署（第 26 项）

### 5.1 本机/局域网

- [x] 新增 `deploy/dev/start-lan.ps1`：可选 `-WithPostgres`（Docker PG）与 `-WithTts`（本机 F5），
      自动选择局域网 IP 设置 `VV_PUBLIC_BASE_URL`，并调用现有 `start-local-test.ps1` 打印手机可填写的地址；
- [x] API 监听 `0.0.0.0:8765`、前端 `0.0.0.0:5174`（沿用 `start-local-test.ps1` 配置）；防火墙/地址说明写入 deployment.md；
- [x] 本次未启动 Windows 侧完整 `start-lan.ps1`（Docker Desktop 不在本会话 PATH），脚本语法解析通过；
      等价的本机 API+前端运行由浏览器冒烟服务验证。

### 5.2 生产 Docker Compose（冒烟记录）

> 以下记录在 WSL Ubuntu 的 Docker 29.1.3 / Compose 2.40.3 上执行，使用 `deploy/prod` 的 Compose 与
> `WEB_PORT=18080`（本机测试用）。由于当前网络对官方 apt/pip/npm 源不稳定，本地 `.env` 设置了
> `APT_MIRROR=mirrors.tuna.tsinghua.edu.cn`、`PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple`、
> `NPM_REGISTRY=https://registry.npmmirror.com`（这些是可选构建参数，默认仍是官方源）。

- [x] `docker compose config -q` 与 `docker compose --profile https config -q` 均通过；
- [x] `docker compose build` 构建 `vistavoice-api:phase4test`、`vistavoice-web:phase4test` 成功；
- [x] `docker compose up -d` 启动 `db(healthy) → migrate(exit 0：0001→0002→0003) → api(healthy) + worker → web`；
      `alembic_version = 0003_phase3_voice_import`；worker 日志“资料导入 worker 已启动（重排中断任务 0 个）”；
- [x] 经 web(18080) 访问 `/health`：`ok=true, version=0.5.0, database=postgresql, database_ok=true`；
      `GET /`、`GET /visitor/welcome` 返回 200 `text/html`（SPA 回退），`/docs` 返回 200；
- [x] 经 web 管理员登录成功；创建景区 `area_7e62a9d6`、上传 1×1 PNG 背景成功；
      **过程中发现并修复 nginx 静态后缀正则抢走 `/media/*.png` 导致 404 的问题**（代理 location 改为 `^~`），
      修复后 `/media/areas/...png` 经 web 返回 `200 image/png`，并带 `Cache-Control: max-age=86400`；
- [x] 经 web 公开目录 `GET /api/public/scenes` 返回新建景区；`POST /api/public/ask/stream` 返回
      `Content-Type: text/event-stream`，收到 `meta/search/delta` 事件（SSE 经 nginx 反代正常，关闭代理缓冲）；
- [x] Edge 浏览器直连 Docker web：管理端登录进入运营总览（横向溢出 0）、游客端首页显示新建景区且背景来自
      `http://127.0.0.1:18080/media/...`，无 console/page error；
- [x] 备份/恢复演练（测试栈）：`scripts/backup.sh` 产出 db SQL、uploads/runtime 卷 tar 与 `.env` 备份；
      备份后新建景区 → `scripts/restore.sh` → 景区列表从 3 个回到 2 个（备份后新增项消失）、
      媒体仍返回 200、`/health` 恢复健康。**过程中发现并修复 `.env` 带 UTF-8 BOM 时 bash source 失败的问题**；
- [ ] 未启动真实 Caddy HTTPS 站点（无公网域名/证书）；`--profile https` 配置仅做静态校验；
- [ ] 生产容器内未放入 faster-whisper 模型（语音识别返回 503 的路径未在本轮以真实模型验证）；
- [ ] 未使用真实豆包/F5 凭证（LLM 未配置，问答走抽取式降级，符合预期）。

### 5.3 备份、恢复与迁移

- [x] `deploy/prod/scripts/backup.sh` / `restore.sh` 已提供（数据库 + uploads/runtime 卷 + `.env`，保留最近 N 份）；
- [x] `deployment.md` 覆盖本机 → PostgreSQL → 云服务器迁移、环境变量、健康检查、日志、升级/回滚与安全清单；
- [x] 备份/恢复脚本已在 Compose 测试栈实际演练（见 5.2：备份后新增的数据在恢复后消失，媒体/健康检查正常）；
      脚本已兼容 Windows 编辑器可能写入的 `.env` UTF-8 BOM 与 CRLF。

## 6. CI 与发布文档（第 27 项）

- [x] `.github/workflows/ci.yml`：backend / frontend / android / desktop / docker 五个 job，打包产物上传 artifact；
- [x] 发布/验收/部署/回滚/安装文档：`docs/phase4/`（offline、desktop、packaging、deployment、contracts、acceptance、e2e-checklist）
      与本 CR 文档；README 中英文入口同步；
- [x] 首版端到端验收清单：[e2e-checklist.md](./e2e-checklist.md)（含范围红线与未完成项汇总）；
- [x] 首版可交付构建产物：debug/release APK、Windows NSIS 安装包、Docker 部署文件（见第 8 节）；
- [x] GitHub Actions 已实际运行通过：PR #13 的 CI run `52775991850`（提交 `4481a69`）五个 job
      （backend / frontend / android / desktop / docker）全部 success；期间修复了
      setup-android v3 安装已移除 `tools` 包、Capacitor CLI 9 需要 Node 24 两个 CI 问题。
- [x] TTS/ASR/Live2D 许可与隐私检查项写入 README 与 [deployment.md](./deployment.md) 第 8 节、[e2e-checklist.md](./e2e-checklist.md) J 节
      （最终签收需负责人确认）。

## 7. 浏览器冒烟（真实 FastAPI + 临时 SQLite + 前端 preview）

脚本：`frontend/test/phase4-ui-check.mjs`；后端：`backend/scripts/phase3_smoke_server.py`（仅 LLM/ASR/TTS 为测试替身）。
复跑步骤见 [offline.md](./offline.md) 第 6 节。最终一次运行（2026-12-30）结果：

- `ok=true`；新建景区 `area_f834d84f`，发布景点 `att-9a32e9be00`；
- 在线预加载后 localStorage 缓存键：
  `vv.cache.v1.scenes`、`vv.cache.v1.guideOptions:area_f834d84f`、`vv.cache.v1.attractions:area_f834d84f`、
  `vv.cache.v1.attraction:att-9a32e9be00`、`vv.cache.v1.guideConfig:15:area_f834d84f`；
- 断网（`context.setOffline(true)`）后：离线横幅出现；首页仍显示景区与景点；背景 `--landscape` 来自 Cache Storage
  的 `blob:` URL；探索景点与景点详情离线可看；对话发送出现“需要联网才能使用 AI 对话”；
  恢复网络后横幅消失、页面标记在线、探索景点数据重新可用；
- 管理端：4 个视口 × 6 个页面 = **24 组布局检查全部通过，最大 `overflowX=0`**；
- 管理端 API 请求被拦截（模拟服务器停机）：显示“无法连接服务器…”横幅、URL 保持 `/admin/dashboard`
  （登录态保留）；恢复后点「重试连接」→ 重新加载 → 横幅消失、运营总览恢复；
- 页面无未捕获异常；控制台仅过滤离线/拦截造成的网络噪声；
- 结果 JSON：[phase4-ui-result.json](./phase4-ui-result.json)；
- 截图：
  [phase4-offline-welcome.png](./phase4-offline-welcome.png)、
  [phase4-offline-attraction.png](./phase4-offline-attraction.png)、
  [phase4-offline-chat-guard.png](./phase4-offline-chat-guard.png)、
  [phase4-admin-offline.png](./phase4-admin-offline.png)、
  [phase4-admin-dashboard-125.png](./phase4-admin-dashboard-125.png)、
  [phase4-admin-dashboard-150.png](./phase4-admin-dashboard-150.png)、
  [phase4-admin-imports-150.png](./phase4-admin-imports-150.png)。

## 8. 本轮构建产物

> 产物位于 `release/`（已 gitignore，不提交）；可用第 0 节与 `packaging.md` 的命令重建。

| 产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `VistaVoice-1.0.0-debug.apk` | 28.65 MB | `CBBA7736061DD0F09F36A28B325D87A31F6E9011B95A4EA3C943820926EE70A3` |
| `VistaVoice-1.0.0-release.apk` | 24.33 MB | `E5E5688BE5A3BA8E40A9B3FF6FFF5DFE4935DF9482E19CA7449338CE84C696E7` |
| `VistaVoice-Admin-1.0.0-release-x64-setup.exe` | 25.19 MB | `38D7343723861B1C934EAEC565C6F6AEBA154C5308412788BE876D4C61B41262` |

> 说明：上表为 2026-12-31 晚合并 PR15（桌面画廊/管理端浅色/山水小娟 Live2D）并把启动规则改为
> “未登录每次打开都进入景区/导游选择页、已登录直接进入景区”后的最终产物；APK 资源核对含新引导页文案、
> splash_logo 与 xiaojuan 模型资源。合并与规则调整记录见 [android-device-test-report.md](./android-device-test-report.md) 第 13 节。
> 正式签名密钥 `apps/mobile/android/keystore/` 与 `keystore.properties` 仅在本机，已 gitignore，请负责人备份。

## 9. 本轮未验证 / 环境限制（上线前必须补齐）

1. **Android 真机剩余项**：2026-12-31 已在 HONOR 70 上实测安装、首次配置、匿名额度、注册登录、我的导游/Live2D、
   豆包与 F5 真实语音、文本问答、重启恢复、路线/定位、管理端修改生效、导入发布后检索、账号禁用/重置、
   ASR 录音上传与编辑、WebView/服务器层离线模拟（见 [android-device-test-report.md](./android-device-test-report.md)）。
   仍未验证：release 包真实 HTTPS 联网、飞行模式/系统真实断网与断网重开 APP（按用户要求未改动手机网络与热点）、
   低端机降级、安全区/屏幕比例矩阵、目标语音句的 ASR 识别准确率（环境噪声干扰）。
   `build-android.ps1` 在 Windows 实测通过；CI 的 Ubuntu Android 打包已通过（run `52776655265`）。
2. **Windows 真实桌面剩余项**：用户已确认 `perMachine` 安装包（UAC 提权）安装/启动、首次配置服务器、管理员登录、
   主要页面与服务器地址切换成功；仍建议补做卸载流程与真实系统 150% 缩放的窗口观感检查。
   本代理会话中直接启动 Tauri exe 仍受 WebView2 `os error 5（拒绝访问）` 限制，无法自动化桌面交互。
3. **HTTPS 真实域名**：本机无公网域名，未验证 Let's Encrypt 签发/Caddy 生效；Compose 配置与 HTTP 冒烟已验证，
   `--profile https` 配置已静态校验。
4. **真实语音**：已在真机复验真实豆包与 F5 合成（试听 + 回答语音均返回 200，页面进入“讲解中”播放态且 Live2D 正常渲染；口型形变未做逐帧量化）；
   真实 faster-whisper 已对手机录音返回可读中文（环境讲话），但目标测试句识别准确率与合成音质的主观听感未量化评价；
   生产 Compose 卷中未放入 faster-whisper 模型，真实模型推理仅在本地 Windows 后端验证。
5. **远端 CI**：已验证通过（PR #13，run `52775991850`/`52776655265` 五个 job 全 success）；合并后仍需观察后续提交。
6. **备份/恢复脚本**：已在 Compose 测试栈实际演练 `backup.sh → restore.sh`（数据回滚与媒体/健康检查通过）；
   尚未在生产真实数据上演练，上线前建议在隔离环境再跑一次。
7. **签名**：Windows 安装包无正式代码签名（SmartScreen 可能提示）；Android 使用本机自签证书，正式发布应替换并离线备份密钥。

## 10. 复跑步骤

```powershell
# 自动化
cd backend; ..\.venv\Scripts\python.exe -m pytest -q
cd ..\frontend; npm run typecheck; npm test
$env:TEMP = (Resolve-Path ..\.runtime-temp).Path; $env:TMP = $env:TEMP; npm run build

# 浏览器冒烟（3 个终端）
.\.venv\Scripts\python.exe backend\scripts\phase3_smoke_server.py
cd frontend; npm run preview -- --port 4174
cd frontend; $env:API_URL='http://127.0.0.1:8799'; $env:BASE_URL='http://127.0.0.1:4174'; node test/phase4-ui-check.mjs

# Android / Windows 安装包
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode debug
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode release
powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1

# 生产 Docker（Linux/WSL；先准备 deploy/prod/.env）
cd deploy\prod; docker compose up -d --build; docker compose ps; curl -s http://127.0.0.1:8080/health
```
