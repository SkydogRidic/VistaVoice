# 第四阶段验收清单与验证记录

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第四阶段（第 22–27 项）。
> 本轮验证环境：Windows 11 + Python 3.12.14（`.venv`）+ Node 24.14.1 / npm + JDK 25（Microsoft OpenJDK）
> + Android SDK platform 37/build-tools 37.0.0 + Rust 1.101（cargo）+ WSL Ubuntu Docker 29.1.3 / Compose 2.40.3。
> 验证日期：2026-12-30。**本轮没有连接 Android 真机、没有真实 Windows 桌面会话**，详见第 9 节。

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
- 前端：`typecheck` 通过；`npm test` **7 个文件 40 项全部通过**（新增 `src/lib/offline.test.ts` 10 项：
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
- 未验证：Android 真机断网重开 APP（见 [e2e-checklist.md](./e2e-checklist.md) E 节）。

## 2. 管理端回归与桌面适配（第 23 项）

- [x] 管理端原有功能页面在复用的前端中保持可访问：运营总览、知识库、资料导入、景区与素材、数字人、
      声音库、技能与人设、模型设置、数据报告、数据大屏、系统管理（浏览器冒烟覆盖其中 6 个主页面；其余沿用前阶段）；
- [x] 100%（1360×860）、125%（1088×688）、150%（907×573）对应逻辑视口与 880×560 最小窗口下：
      6 个主页面均无页面级横向溢出（`documentElement.scrollWidth - innerWidth` 最大值 **0**），侧栏与顶栏可见；
- [x] 服务器不可达时显示可读横幅、保留登录会话、不跳回登录页；「重试连接」成功后页面重新加载并恢复数据；
- [x] 服务器地址切换入口保留（入口页/登录页/管理端侧栏）；
- [x] 无头/无桌面环境下 Tauri exe 启动尝试记录：WebView2 初始化返回 `os error 5（拒绝访问）`，
      无法在本会话完成桌面窗口交互（与第一阶段“无头会话未完成桌面交互冒烟”一致）；已在 Edge（同 WebView2 内核）
      等价视口完成布局与弱网验证。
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
- [x] 产物：`release/VistaVoice-1.0.0-debug.apk`（21.00 MB，最终源码重建）、`release/VistaVoice-1.0.0-release.apk`（17.08 MB）。
- 未验证：Android 真机安装、首次服务器配置、Live2D/录音/播放/安全区/断网/重启保持（[e2e-checklist.md](./e2e-checklist.md) G 节）。
- 说明：[packaging.md](./packaging.md)。

## 4. Windows 管理端安装包（第 25 项）

- [x] Tauri 2 NSIS 安装包构建成功：`release/VistaVoice-Admin-1.0.0-release-x64-setup.exe`（19.39 MB）；
- [x] 版本 1.0.0（`tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 同步）；
- [x] NSIS 当前用户安装、简体中文、内嵌 WebView2 Bootstrapper；窗口默认 1360×860、最小 880×560、居中；
- [x] 安装包不包含 FastAPI/数据库/模型；未启用自动更新；预留 Windows 代码签名配置；
- [x] 安装/首次连接/切换服务器说明：[packaging.md](./packaging.md) 第 2 节、[desktop.md](./desktop.md) 第 4 节。
- 未验证：真实 Windows 桌面安装/卸载/登录/操作与系统 DPI 实际观感（[e2e-checklist.md](./e2e-checklist.md) H 节）。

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
| `VistaVoice-1.0.0-debug.apk` | 21.00 MB | `0B66438D4F80878EC080A75903C2D889E7B055013E4ADF316A46DA231762C29E` |
| `VistaVoice-1.0.0-release.apk` | 17.08 MB | `35CEAFF677D43431767A6C01B85A460539ED728DB1C9D182612BC355BF8AA78A` |
| `VistaVoice-Admin-1.0.0-release-x64-setup.exe` | 19.39 MB | `4F43A3E6D2E268F970A313D11AEAB2A9158BFE7AF8B7BCC79B4CCCD3E402F42D` |

> 说明：debug APK 在 `offline.ts` 媒体缓存通知修复（22:14）之后已用最终源码重新构建（22:48），
> 上表哈希为最终产物；release APK 的 `cap sync` 发生在 22:14（最终前端源码之后），包含同一份应用代码。
> 正式签名密钥 `apps/mobile/android/keystore/` 与 `keystore.properties` 仅在本机，已 gitignore，请负责人备份。

## 9. 本轮未验证 / 环境限制（上线前必须补齐）

1. **Android 真机**：`adb devices` 为空，无可用设备/模拟器；未做安装 APK、首次配置服务器、Live2D、录音/播放/口型、
   断网重开、登录态持久化与飞行模式复验。已用 aapt2/apksigner 验证包元数据、权限、网络策略与签名。
   另：`apps/mobile/android` 的 `build-android.ps1` 在 Windows 上实测通过；CI 的 Ubuntu Android 打包未在本地运行。
2. **Windows 真实桌面**：本轮会话中启动 release exe 失败于 `Failed to setup app: 拒绝访问 (os error 5)`
   （WebView2 初始化/桌面会话权限，非代码语法错误）；因此未做安装/卸载/登录/DPI 实机观感。已用 Edge 同内核等价视口完成布局与弱网验证。
3. **HTTPS 真实域名**：本机无公网域名，未验证 Let's Encrypt 签发/Caddy 生效；Compose 配置与 HTTP 冒烟已验证，
   `--profile https` 配置已静态校验。
4. **真实语音**：未用真实豆包凭证/F5 worker 复验合成，未放入真实 faster-whisper large-v3 模型验证识别（生产卷说明已给出）。
5. **远端 CI**：工作流为新增，未在 GitHub 上触发；本机已执行与之等价的测试/构建/打包。
6. **备份/恢复脚本**：未在真实生产卷上执行恢复；建议上线前在测试环境跑一次 `backup.sh` → `restore.sh`。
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
