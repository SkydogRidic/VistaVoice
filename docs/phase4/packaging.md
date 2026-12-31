# 第四阶段 · Android 游客端与 Windows 管理端打包（第 24–25 项）

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 24、25 项。
> 构建产物不提交仓库（`.gitignore` 已忽略 `release/`、Android 签名密钥与 `build/` 目录），
> 可按本文脚本重复生成。

## 1. Android 游客端（第 24 项）

### 1.1 应用配置

| 项目 | 值 |
| --- | --- |
| 应用名 | `VistaVoice`（`strings.xml`） |
| 包名 / applicationId | `com.vistavoice.guide` |
| versionName / versionCode | `1.0.0` / `1`（`apps/mobile/android/app/build.gradle`） |
| minSdk / targetSdk / compileSdk | 26 / 37 / 37（`docs/phase1/app-shells.md` 沿用；Android 8.0+） |
| 权限 | `INTERNET`、`RECORD_AUDIO`、`MODIFY_AUDIO_SETTINGS`（Capacitor 录音路由用）以及 AndroidX 内部动态广播权限；**无定位、无存储、无相机权限** |
| 图标 | 品牌深绿 `#28594F` + 米白 V + 金色点；适配图标（前景/背景/圆形）与旧版图标均已生成 |
| 启动页 | 11 个 drawable 尺寸（竖屏/横屏/通用），品牌图标 + “VistaVoice / 景区 AI 数字人导游”；Android 12+ 使用 SplashScreen 主题色与前景图 |
| 主题色 | `colorPrimary #28594F`、`colorPrimaryDark #16352E`、`colorAccent #C5A46D`、启动页底色 `#F6F1E4` |
| 服务器地址 | 运行时在 APP 内填写，保存在 `localStorage`，不硬编码 `127.0.0.1` |
| 最低 Android | API 26（Android 8.0） |

图标/启动页由脚本生成，可重复执行（需要 Pillow）：

```powershell
python apps\mobile\scripts\generate_assets.py
```

生成脚本：`apps/mobile/scripts/generate_assets.py`。生成结果已提交到 `apps/mobile/android/app/src/main/res/`。

### 1.2 调试包与正式包的网络策略

- **debug**：`main` 资源 `res/xml/network_security_config.xml` 允许明文 HTTP，方便手机连 `http://<局域网IP>:8765`。
- **release**：`app/src/release/res/xml/network_security_config.xml` 覆盖为 `cleartextTrafficPermitted="false"`；
  正式包**要求 HTTPS**，服务器地址必须填写 `https://` 域名（局域网 HTTP 调试请用 debug 包）。
- `capacitor.config.ts` 保留 `server.cleartext: true` 供 `cap sync` 生成 debug 配置；release 构建由 release 资源覆盖，
  已通过 `aapt2 dump xmltree` 确认正式包最终资源为 `cleartextTrafficPermitted=false`。
- 两端 APP 都不内嵌 FastAPI、数据库或模型；客户端不做本地 ASR/TTS/LLM。

### 1.3 构建脚本

前置：Node.js 24+（Capacitor CLI 9 要求；本机实测 24.14.1）、JDK 17+（本机实测 JDK 25）、
Android SDK（platforms;android-37、build-tools 37.0.0）、
`frontend` 与 `apps/mobile` 已 `npm install`。脚本会自动查找 `%LOCALAPPDATA%\Android\Sdk` 与 `JAVA_HOME`。

```powershell
# 调试包（允许局域网 HTTP）
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode debug
# 或：cd apps/mobile; npm run build:debug

# 生成 spec 用本机签名密钥（仅首次；输出 android\keystore\ 与 keystore.properties，均被 gitignore）
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\init-release-keystore.ps1

# 正式包（要求 HTTPS；已签名）
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode release
# 或：cd apps/mobile; npm run build:release
```

脚本依次执行：`frontend` 生产构建（自动把 `TEMP/TMP` 指到 `.runtime-temp`，规避本机系统 TEMP 不可写）→
`npx cap sync android` → `gradlew assembleDebug|assembleRelease` → 复制 APK 到 `release/`。
可选 `-SkipWebBuild` / `-SkipSync` 只重打包原生工程。

签名：`app/build.gradle` 读取 `android/keystore.properties`（存在时才配置 release signingConfig）；
未配置时生成未签名 release APK。`keystore.properties` 的 `storeFile` 相对 `android/` 目录。
**请安全备份密钥**；丢失后无法覆盖升级已安装的正式包，也不要把密钥提交仓库。

### 1.4 本次构建产物（本机 2026-12-30）

| 产物 | 大小 | 说明 |
| --- | --- | --- |
| `release/VistaVoice-1.0.0-debug.apk` | 28.65 MB | minSdk 26 / targetSdk 37 / versionName 1.0.0；明文 HTTP 允许（含 PR15 山水小娟资源与最新启动规则） |
| `release/VistaVoice-1.0.0-release.apk` | 24.33 MB | R8 压缩、正式签名（V2 Signer，本地自签证书 `CN=VistaVoice`）；明文 HTTP 禁止 |

SHA-256（本机当前产物，二进制不提交仓库）：

```text
CBBA7736061DD0F09F36A28B325D87A31F6E9011B95A4EA3C943820926EE70A3  VistaVoice-1.0.0-debug.apk
E5E5688BE5A3BA8E40A9B3FF6FFF5DFE4935DF9482E19CA7449338CE84C696E7  VistaVoice-1.0.0-release.apk
```

APK 元数据核对（`aapt2 dump badging`）：

```text
package: name='com.vistavoice.guide' versionCode='1' versionName='1.0.0'
targetSdkVersion:'37'
uses-permission: INTERNET / RECORD_AUDIO / MODIFY_AUDIO_SETTINGS / DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
application-label:'VistaVoice'
```

签名核对：`apksigner verify --print-certs release/VistaVoice-1.0.0-release.apk` 通过
（`V2 Signer: certificate DN: CN=VistaVoice, OU=VistaVoice, O=VistaVoice, L=Wuxi, ST=Jiangsu, C=CN`）。

> 2026-12-31 已在 HONOR 70（Android 14，序列号 `AVKY022922012881`）上安装本 debug APK 并清数据，
> 实测首次局域网配置、匿名额度、注册登录、我的导游/Live2D、豆包与 F5 真实语音、文本问答、重启恢复、
> 路线/定位、管理端修改生效、资料导入发布后检索、账号禁用/重置、WebView 层离线模拟与 ASR 录音上传；
> 详见 [android-device-test-report.md](./android-device-test-report.md)。仍未验证 release 包真实 HTTPS 联网、
> 手机系统真实飞行模式/断网重开、低端机降级与 ASR 目标句准确率。

### 1.5 安装与首次连接

1. 将 `release/VistaVoice-1.0.0-debug.apk` 传到 Android 8.0+ 手机并允许安装未知来源应用。
2. 首次启动进入服务器配置页，填写 `http://<服务器局域网IP>:8765`（手机与服务器同一局域网，
   Windows 防火墙放行 TCP 8765），点击「检测连通性」→「保存并进入」。
3. 在 APP 内浏览景区、配置「我的导游」、对话/语音；服务器地址保存在本机，重开保持。
4. 正式环境使用 `VistaVoice-1.0.0-release.apk` + HTTPS 服务器地址（如 `https://voice.example.com`）；
   该包禁止明文 HTTP。

## 2. Windows 管理端（第 25 项）

### 2.1 应用配置

| 项目 | 值 |
| --- | --- |
| 产品名称 | `VistaVoice Admin` |
| identifier | `com.vistavoice.admin` |
| 版本 | 1.0.0（`tauri.conf.json` 与 `Cargo.toml`） |
| 安装包 | NSIS（`VistaVoice-Admin-1.0.0-release-x64-setup.exe`） |
| 安装模式 | 按机器安装（`installMode: perMachine`，需要 UAC 管理员确认，安装到 Program Files；避免低完整性令牌下写入 `%LOCALAPPDATA%` 失败） |
| 安装语言 | 简体中文（`languages: ["SimpChinese"]`，不显示语言选择器） |
| WebView2 | `embedBootstrapper`（安装包内嵌引导器，缺少 WebView2 时自动下载安装，静默） |
| 最小窗口 | 880×560，默认 1360×860，居中，可拉伸/最大化 |
| 安装包内容 | 仅前端管理页面与 Tauri 壳；**不包含** FastAPI、数据库、模型或密钥 |
| 自动更新 | 首版不做（未引入 updater 插件） |
| 代码签名 | 预留：在 `bundle.windows` 配置 `certificateThumbprint`/`digestAlgorithm`/`timestampUrl`（正式证书后续提供，不写入仓库） |

### 2.2 构建

前置：Rust stable（cargo）、MSVC Build Tools（Visual Studio C++ 生成工具）、WebView2 Runtime（Win11 自带）、
`frontend` 与 `apps/desktop` 已 `npm install`。

```powershell
powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1
# 调试版：... -Debug
# 或：cd apps\desktop; npm run build
```

脚本会显式构建 `frontend/dist`、执行 `npx tauri build --bundles nsis`，并把
`src-tauri/target/release/bundle/nsis/VistaVoice Admin_<版本>_x64-setup.exe` 复制到
`release/VistaVoice-Admin-1.0.0-release-x64-setup.exe`。

### 2.3 本次构建产物（本机 2026-12-30）

| 产物 | 大小 | 说明 |
| --- | --- | --- |
| `release/VistaVoice-Admin-1.0.0-release-x64-setup.exe` | 约 25.2 MB | NSIS 按机器安装包（UAC 提权），内嵌 WebView2 Bootstrapper；含 PR15 管理端浅色与桌面画廊/山水小娟资源 |

```text
38D7343723861B1C934EAEC565C6F6AEBA154C5308412788BE876D4C61B41262  VistaVoice-Admin-1.0.0-release-x64-setup.exe
```

构建日志确认 `Finished 1 bundle at: .../VistaVoice Admin_1.0.0_x64-setup.exe`。
（实际下载地址为微软 WebView2 Bootstrapper；离线安装环境可改 `webviewInstallMode.type` 为
`offlineInstaller` 并放入对应 WebView2 离线安装器。）

### 2.4 安装与连接

1. 双击安装包并在 UAC 提示中允许管理员提权（安装到 Program Files；不会把服务端/数据库装进本机）。
2. 启动 `VistaVoice Admin`，在「连接 VistaVoice 服务器」填写服务器地址并检测连通性；
   详细步骤见 [desktop.md](./desktop.md) 第 4 节。
3. 管理员登录后即可使用运营总览、知识库、资料导入、景区与素材、数字人、声音库、技能/人设、模型设置、
   数据报告/大屏、系统管理等原有页面。

## 3. CI 打包检查

`.github/workflows/ci.yml` 包含：

- `backend`：Python 3.12 安装 `backend/requirements.txt` 后跑 SQLite pytest；
- `frontend`：Node 22 `npm ci` → typecheck → Vitest → 生产构建；
- `android`：Ubuntu + JDK 21 + Android SDK，`npm ci`（frontend/mobile）→ 构建前端 → `cap sync` →
  `./gradlew assembleDebug` → 上传 `app-debug.apk`；
- `desktop`：Windows runner + Rust stable + npm → `npx tauri build --bundles nsis` → 上传 NSIS 安装包；
- `docker`：校验 `deploy/prod/docker-compose.yml` 配置并构建 `api`/`web` 镜像。

> CI 工作流已在 GitHub 上实际运行通过（PR #13，run `52775991850`，提交 `4481a69`）：五个 job 全部 success。
> 本机同时执行了 `backend`、`frontend`、`docker config` 检查与 Android/Windows 本机构建。
