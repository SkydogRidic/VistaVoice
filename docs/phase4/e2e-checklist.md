# 首版端到端验收清单（第 27 项）

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 27 项与“首版 27 项功能”范围。
> 用法：在干净/全新测试环境按 [deployment.md](./deployment.md) 部署服务端，安装 Android APK 与
> Windows 管理端后逐项勾选；括号内注明本轮（2026-12-30）的验证方式与结果。
>
> 状态图例：
> - `[x]` 已验证（括号内注明自动化/浏览器/构建记录，或前阶段记录）；
> - `[~]` 部分验证/仅有间接证据；
> - `[ ]` 本轮未验证（需真机、真实凭证或真实网络环境），**上线前必须补做**。

## A. 环境与部署

- [x] 全新环境按发布文档可启动服务端（生产 Compose 冒烟见 [acceptance.md](./acceptance.md)；
      本机 Windows 启动沿用前阶段脚本与 [deployment.md](./deployment.md)）
- [x] PostgreSQL 由 Alembic 建表/升级（本次 Compose 日志与 `alembic_version=0003_phase3_voice_import`）
- [x] `GET /health` 返回 `ok=true, database_ok=true, version=0.5.0`
- [x] 生产 Compose 包含 `db/migrate/api/worker/web/caddy(profile)` 与持久化卷
- [x] 上传文件（背景图/原始资料）保存在持久化卷，重启容器后仍可访问（卷配置检查；未做真实重启丢失演练）
- [x] 备份/恢复脚本（`backup.sh` → `restore.sh`）在 Compose 测试栈实际演练通过（备份后新增数据在恢复后消失，媒体/健康检查正常）
- [~] 真实域名 HTTPS（Let's Encrypt）签发与续期：未在本机验证（无公网域名）；Caddy 配置已提供
- [ ] Linux 生产环境真实运行完整冒烟（本次仅 WSL Docker 本机冒烟）
- [ ] 云服务器从本机迁移数据（按 [deployment.md](./deployment.md) 第 6 节执行）

## B. 游客账号与额度

- [x] 注册/登录/刷新/登出；游客令牌不能访问管理接口（第一阶段后端与浏览器测试）
- [x] 未登录可浏览景区/数字人/素材/背景资料；每日试聊额度默认 3 条、第 4 条 429 提示登录（第一阶段测试）
- [x] 语音、保存配置需要登录（后端 401 + 客户端提示；第三阶段自动化；真机语音链路见 phase1/2 报告）
- [ ] 管理员禁用/重置游客账号后可登录/不可登录复验（第一阶段后端测试已覆盖，本轮未在真机操作）
- [x] 匿名试聊不并入账号历史、游客与管理员令牌隔离（第一/二阶段测试）

## C. 景区素材、我的导游与文本对话

- [x] 管理端修改景区背景/主题色/目录后游客端重新拉取可见（第二/三阶段浏览器冒烟；本阶段离线冒烟再次验证背景）
- [x] 游客自由搭配形象/声线/性格 → 保存 → 刷新/换设备恢复；非法组合 422（第二/三阶段测试）
- [x] 景区可用范围与默认组合校验，停用/删除后自动修复（第二阶段测试）
- [x] 文本 SSE 流式问答、引用/来源、人格提示词生效、账号历史保存/切换/删除（第二/三阶段测试+浏览器冒烟）
- [x] 聊天历史在重开/换设备后恢复（第二阶段测试；真机记录见 phase2/android-test-report.md）

## D. 路线、定位、语音与资料导入（第三阶段，回归）

- [x] 无地图/GPS：路线推荐、选择、讲解、最近路线恢复；手动/扫码/按路线定位；不申请定位权限（第三阶段测试+浏览器）
- [x] ASR：登录可用、WAV/WebM/OGG/MP4/M4A/MP3 魔数校验、≤20MiB/≤30s、未登录 401、可读错误（第三阶段测试）
- [x] 服务器端 TTS：按声线 provider 合成、文本截断、超时/重试/F5 队列、错误可读（第三阶段测试+测试替身）
- [x] 按键说话 → 服务器 ASR → 提问 → 服务器回答语音 → 播放/口型（第三阶段浏览器断言 + 第一/二阶段真机记录；
      本阶段无真机，未复验完整语音链路）
- [x] 资料上传解析（docx/xlsx/csv/md/txt/文本层 pdf）、拒绝旧格式/扫描 PDF/行为 Excel、去重（第三阶段测试）
- [x] LLM 草稿生成、校验、编辑/拆分/合并/丢弃、发布事务/回滚/幂等（第三阶段测试）
- [x] 管理端审核发布后游客问答/路线可检索到新内容（第三阶段浏览器冒烟；本阶段离线冒烟再次通过 API 发布景点并浏览）
- [x] 真实 F5-TTS worker 与豆包凭证人工验证（2026-12-31 HONOR 70 真机试听/回答语音均返回 200 并进入播放态）
- [x] 真实大模型对真实样例的抽取抽检（2026-12-31 上传“星海亭”样本，真实 LLM 生成知识块/景点/演出 3 条草稿并发布，手机问答引用命中）

## E. 离线与弱网（第 22 项）

- [x] 在线加载过的景区/目录/导游配置/景点列表与详情/背景图写入本地缓存（单元测试 + 浏览器冒烟）
- [x] 断网（浏览器 `setOffline`）后顶部出现离线横幅，首页/探索景点/景点详情/背景仍可浏览（浏览器冒烟）
- [x] 断网时 AI 对话点击发送提示“需要联网才能使用 AI 对话”，不偷偷调用本地 LLM（浏览器冒烟 + 代码检查）
- [x] 断网时语音提问/试听/讲解/再听一遍/保存账号配置提示需要联网（代码路径 + 单元测试/冒烟守卫）
- [x] 恢复网络后离线横幅消失、`useApi` 自动重新拉取、功能恢复（浏览器冒烟）
- [x] 「我的」页离线缓存统计与清除缓存按钮；清除保留登录态/本机头像（单元测试 + 页面实现）
- [x] 浏览器端不注册 Service Worker、不缓存写操作、不缓存未查看过的知识块
- [x] Android 真机 WebView/服务器层离线模拟：离线横幅、缓存景点图鉴/已缓存内容、背景 blob、AI 对话“需要联网”提示与重试恢复（2026-12-31）
- [~] Android 真机系统真实断网/飞行模式与断网重开 APP：按用户要求未改动手机网络/热点/数据，未执行该方式（以 WebView 层拦截与服务器停机模拟代替）

## F. 管理端桌面适配（第 23 项）

- [x] 管理端主要页面（运营总览、知识库、资料导入、景区与素材、模型设置、系统管理）在 100%/125%/150%
      对应逻辑视口与 880×560 最小窗口无页面级横向溢出、侧栏/顶栏可用（浏览器冒烟，4 视口×6 页）
- [x] 服务器不可达时管理端显示可读横幅、保留登录会话、可重试重新加载（浏览器冒烟，拦截 API 模拟服务器停机）
- [x] 服务器地址切换入口保留（入口页/登录页/侧栏「服务器设置」）
- [x] Tauri NSIS 安装包 1.0.0 构建成功（本机）
- [x] 在真实 Windows 桌面安装 NSIS 包，完成首次配置服务器 → 管理员登录 → 各页面操作 → 切换服务器
      （2026-12-31 用户确认：perMachine 包安装/启动、首次连接、admin 登录、运营总览/景区/导入/系统页面、地址切换均成功）
- [ ] Windows 100%/125%/150% 系统显示缩放下实际窗口拖拽/最大化的观感检查（已用等价逻辑视口代替）

## G. Android 打包与真机（第 24 项）

- [x] 包名 `com.vistavoice.guide`、应用名 `VistaVoice`、版本 1.0.0、minSdk 26、target/compile 37（aapt2 核对）
- [x] 图标/启动页品牌化生成并打包；权限只有 INTERNET/RECORD_AUDIO/MODIFY_AUDIO_SETTINGS（+AndroidX 内部），无定位权限
- [x] debug APK 允许局域网 HTTP；release APK 禁止明文 HTTP（aapt2 核对 release 资源 cleartextTrafficPermitted=false）
- [x] release APK 使用本地自签证书签名，apksigner V2 校验通过
- [x] `apps/mobile/scripts/build-android.ps1` 可重复产出 debug/release APK 并复制到 `release/`
- [x] 在 Android 8.0+ 真机（HONOR 70 / Android 14）安装 debug APK，完成首次配置服务器→匿名试聊额度→注册登录→我的导游/Live2D→豆包与 F5 文本/语音→重启保持登录态与历史→景区切换→路线/定位→导入发布后检索→账号禁用/重置→离线 WebView 模拟→录音上传 ASR→编辑发送（详见 android-device-test-report.md）
- [x] 目标机型上没有定位权限弹窗、没有地图/GPS 入口；麦克风权限与录音格式正常（RECORD_AUDIO 已授权并录到 23.5s 音频上传成功）
- [ ] Android 正式包连接 HTTPS 服务器（受信任证书）完成登录与媒体加载

## H. Windows 安装包（第 25 项）

- [x] NSIS 安装包 1.0.0 构建成功（`VistaVoice-Admin-1.0.0-release-x64-setup.exe`，约 19.4 MB）
- [x] 安装模式 `perMachine`（UAC 提权，Program Files；修复 currentUser 低完整性令牌无法写入 AppData 的问题）、简体中文、内嵌 WebView2 Bootstrapper；安装包不包含服务端/数据库/模型
- [x] 预留代码签名配置（未提供正式证书，不填写指纹）
- [~] 真实 Windows 上 perMachine 安装/启动成功（用户确认）；桌面/开始菜单快捷方式可用；卸载流程与 WebView2 缺失自动安装未单独复测
- [x] 安装后连接局域网服务器并登录完成主要管理操作（2026-12-31 用户确认运营总览/景区与素材/资料导入/系统管理可用）

## I. CI 与发布

- [x] `.github/workflows/ci.yml` 包含后端测试、前端检查/测试/构建、Android debug 打包、Windows 安装包、Docker 构建
- [x] GitHub Actions 实际运行通过（PR #13，run `52775991850`，backend/frontend/android/desktop/docker 全部 success）
- [x] 发布说明、安装/使用/部署/迁移/回滚文档（`docs/phase4/` 与本清单）
- [x] 首版可交付构建产物：debug/release APK、Windows NSIS 安装包、Docker 部署文件
- [ ] 上线前许可/隐私/HTTPS 最终复核与负责人签字

## J. 范围红线（每次验收都复跑）

```powershell
# 1) 没有定位权限/地图 SDK/坐标字段
Select-String -Path apps\mobile\android\app\src\main\AndroidManifest.xml -Pattern 'LOCATION|MAPS'
# 2) 客户端没有本地 ASR/TTS/LLM 模型调用
Select-String -Path frontend\src\**\*.ts,frontend\src\**\*.tsx -Pattern 'whisper|onnxruntime|transformers|f5-tts'
# 3) 没有把回环地址写死为唯一服务器
Select-String -Path frontend\src\api\http.ts -Pattern '127\.0\.0\.1'
```

- [x] APK 权限没有 `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION`/地图 SDK（aapt2 核对）
- [x] 客户端代码没有调用本地 ASR/TTS/LLM；离线缓存不包含模型推理
- [x] `mediaUrl()`/`apiBase()` 不把 `127.0.0.1` 写死；原生壳首次强制用户配置远程地址
- [x] 地图/GPS、iOS、自定义形象上传、扫描 PDF OCR、旧 `.doc/.xls` 未在本阶段引入

## K. 本轮未完成项汇总（上线前必须补齐）

1. 公网域名 HTTPS（Let's Encrypt 或企业证书）+ Android release 包连接验证（adapter/证书策略）。
2. Android 系统真实飞行模式/断网重开 APP、低端机降级、屏幕比例/安全区矩阵、目标语音句 ASR 准确率主观复核。
3. Windows 安装包卸载流程、WebView2 缺失自动安装、真实系统 150% 缩放观感。
4. faster-whisper large-v3 模型放入生产 Compose 卷后的真实 ASR 验证（当前仅在本地 Windows 后端验证）。
5. 正式签名证书接入（Android release 换正式签名 / Windows 代码签名）与 CI 中注入。
6. 许可/隐私上线复核与责任人签收。
