# 两端 APP 壳与远程连接

## 1. 工程位置

| 端 | 位置 | 技术 | 说明 |
| --- | --- | --- | --- |
| 游客端 Android | `apps/mobile/` | React（复用 `frontend/`）+ Capacitor Android | 首版只交付 Android；`minSdk 26`，不申请定位权限 |
| 管理端 Windows | `apps/desktop/` | React（复用 `frontend/`）+ Tauri 2 | 只装管理后台页面，不内嵌 API/数据库 |

前端源码仍是统一的 `frontend/`；两端都构建同一份 `frontend/dist`，在 APP 内通过
“服务器设置”配置远程服务器地址（不写死 `127.0.0.1`）。

## 2. 服务器地址配置与连通性检查

- 运行期地址保存在 `localStorage` 的 `vv.api.base`，所有请求通过 `apiBase()`
  动态读取；改地址无需重新打包。
- 原生壳不会回退到 `127.0.0.1/localhost`（那是设备自身）；即使构建期
  `VITE_API_BASE` 是回环地址也会忽略。首次打开原生壳且尚未配置时，`ServerGate`
  先显示服务器配置页；点击
  “检测连通性”访问 `{地址}/health`（8 秒超时），成功后才允许保存并进入。
- 浏览器入口页、管理登录页、管理后台侧栏提供“服务器设置”入口，进入后可重新检测/切换
  服务器地址（切换后页面会按新地址重新加载数据）。Android 原生访客界面不暴露服务器设置
  与管理端入口；需要换地址时清除应用数据，重启后回到首次配置页。
- 网页调试默认地址为 `VITE_API_BASE`，未设置时回退
  `http://127.0.0.1:8765`；原生壳未配置时为空，强制先配置。
- 每台设备生成持久化设备号 `vv.device.id`，随所有请求发送 `X-Device-Id`，
  用于匿名试聊额度；重启 APP 后保持不变。
- 游客登录态保存在 `localStorage`（`vv.visitor.access` / `vv.visitor.refresh` /
  `vv.visitor.user`），与管理员会话级令牌（`xj.*`）完全分离。

## 3. 构建与启动

### 3.1 游客端 Android（Capacitor）

```powershell
cd apps\mobile
npm install
npm run sync:android          # 构建 frontend/dist 并同步到 android 工程
# 需要 Android SDK + JDK 17+：
cd android
.\gradlew.bat assembleDebug    # 输出 android\app\build\outputs\apk\debug\app-debug.apk
```

或仓库根目录的 `apps/mobile` 下执行 `npm run build:debug`。

- 包名 `com.vistavoice.guide`，应用名 `VistaVoice`。
- 权限只有 `INTERNET`、`RECORD_AUDIO` 与 Capacitor 录音所需的普通权限 `MODIFY_AUDIO_SETTINGS`；无定位/存储/相机权限。
- 调试阶段 `network_security_config.xml` 允许明文 HTTP，便于局域网连接；
  正式包要求 HTTPS（第四阶段）。
- `webDir` 指向 `frontend/dist`；`npm run sync:android` 会重新拷贝产物。
- Android 工程已预生成（`apps/mobile/android/`）；`app/src/main/assets/public`
  是同步生成的忽略目录。

### 3.2 管理端 Windows（Tauri 2）

前置：Rust stable（`rustup`） + MSVC 生成工具 + WebView2 Runtime（Windows 11 一般自带）。

```powershell
cd apps\desktop
npm install
npm run dev          # 开发模式；自动启动 frontend Vite (5174)
npm run build:debug  # 构建调试安装产物（NSIS 在 src-tauri/target/release/bundle）
```

配置：[src-tauri/tauri.conf.json](../../apps/desktop/src-tauri/tauri.conf.json)

- `devUrl`：`http://127.0.0.1:5174`；
- `frontendDist`：`../../../frontend/dist`（构建时由 `beforeBuildCommand` 生成）；
- 窗口最小 1024×700，可最大化/拉伸；管理后台页面原样复用。
- 不引入文件系统/Shell 等插件权限，只保留 `core:default`；不内嵌服务器与数据库。

## 4. 技术验证结论与待真机项

| 项目 | 结论 / 验证方式 |
| --- | --- |
| Android debug APK | 已在本机实际构建成功：Capacitor 9 / Gradle 9.8.2 / AGP 9.4.1，`minSdk 26`、`compileSdk/targetSdk 37`，产物 `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`（约 21 MB）；`aapt2 dump badging` 确认包名 `com.vistavoice.guide`、应用名 `VistaVoice`，权限只有 `INTERNET`、`RECORD_AUDIO` 与 `MODIFY_AUDIO_SETTINGS`（外加 AndroidX 动态广播内部权限），无定位权限 |
| Tauri Windows 管理端 | 已在本机实际构建成功：Tauri 2 / Rust 1.101，调试程序 `src-tauri/target/debug/vistavoice-admin.exe`（约 27.8 MB），NSIS 安装包 `src-tauri/target/debug/bundle/nsis/VistaVoice Admin_0.1.0_x64-setup.exe`（约 18.3 MB）；本无头会话未能完成桌面窗口的交互式冒烟，WebView2 内的实际点击/登录仍需在有桌面的 Windows 环境补做 |
| 运行时服务器地址 | 已实现 `localStorage` 覆盖 + `/health` 连通性检查；前端单测覆盖地址规范化/持久化/设备号/账号隔离 |
| 账号隔离 | 后端测试覆盖游客令牌不能进管理端、管理令牌不能被游客接口当成游客；前端游客/管理员存储分离 |
| 管理后台复用 | Tauri 直接加载同一 `frontend/dist`，无需改管理端 API；Vite 构建通过 |
| 浏览器 UI 冒烟 | Edge headless（430×900 移动视口）运行 `frontend/test/phase1-ui-check.mjs` 通过：页眉与数字人标签隐藏、首页显示“你好，我是你的专属讲解员…”且底部有 5 项导航、从「我的」打开登录弹窗并校验控件不重叠、注册后显示账号信息与头像选择并持久化、聊天不再显示匿名额度；服务器设置健康检查成功；管理端可搜索到新账号并打开“试聊额度”页；无 pageerror/console error/HTTP 4xx/5xx |
| Android 真机（2026-12-30） | HONOR 70（Android 14、Huawei WebView 14 / Chrome 99）实测通过：局域网 `192.168.68.150:8765` 连接、匿名 3 条额度、第 4 条 429、重启保持、注册/登录、禁用/重置密码、录音与 ASR（`audio/webm`）。真机暴露并修复旧 WebView 的 `dvh`/固定底栏/弹窗/顶栏溢出与录音权限桥问题，详见 [android-test-report.md](./android-test-report.md) |
| Android 游客端改版（2026-12-30） | Capacitor 原生壳通过 `data-native` 在任意屏幕方向隐藏访客页眉、logo 与服务器/管理端入口，底部导航固定为“首页 / 智能对话 / 路线规划 / 探索景点 / 我的”；“我的”展示账号信息、景区头像与自行上传的本机照片（居中裁成 320×320 JPEG，按账号保存，旧版预设 id 兼容），并提供景区选择；登录弹窗输入框/按钮实测不重叠。真机安装 debug APK 后验证注册前登录弹窗、登录成功、头像选择跨进程重启保持，以及聊天页无 `Live2D · Haru` / `Live2D 讲解员在线` 标签；截图见 `design4-android-*.png`。后续修复竖屏输入法弹出后误触发双列聊天布局的问题：HONOR 70 真机实测键盘弹起时可视区 360×492，聊天保持单列、面板占满、数字人与底栏隐藏，键盘收起后恢复；系统照片选择器上传测试图片后显示圆形压缩头像，强制停止重启仍保留（截图见 `keyboard-fix-android.png`、`avatar-upload-android.png`）。Edge headless 原生壳模拟（360px 宽、480/330px 高）亦通过 |
| Tauri WebView2 CORS | 服务端 CORS 默认 `*`，允许 `Authorization`、`Content-Type`、`X-Device-Id`；Tauri 远程 fetch 走标准 WebView2 CORS。生产建议把 `VV_CORS_ORIGINS` 设为 `http://tauri.localhost,https://tauri.localhost` 等实际来源并重启 |
| 局域网 HTTP | Capacitor debug 配置允许 cleartext；Android 清单无定位权限 |
| Android WebView WebGL2 / Live2D | 现有 Live2D/PIXI 前端原样打入壳；需要在目标 Android 真机安装 debug APK 并用 `/visitor/avatar-lab`/游客端检查实际帧率、切后台恢复 |
| 录音格式 | 前端当前使用 `MediaRecorder` 默认格式（Android WebView 常见 `audio/webm;codecs=opus`，部分机型 `audio/mp4`/`audio/ogg`），服务端按内容识别 WAV/WebM/OGG/MP4(M4A)；真机仍需逐一确认麦克风权限弹窗与上传格式 |
| 音频播放 | 第一版沿用 `<audio>`/WebAudio 播放服务端返回的音频；Android 首次交互解锁音频仍建议真机复测 |

> 实机项需要在有 Android 设备/模拟器的环境中补做并把结果记录到
> [acceptance.md](./acceptance.md) 的“真机验证”一节；当前已产出可安装 debug 包，
> 工程配置、权限与网络配置均已落盘，缺少的仅是真实设备的运行观察记录。

## 5. 已知边界

- 首版不提供自动更新；正式签名/图标/启动页/包名在第四阶段完善，本阶段已配置应用名与包名。
- 桌面端沿用现有管理后台的响应式布局，100%–150% DPI 深度适配在第四阶段。
- 本地 F5-TTS worker 仍是服务器侧/本机测试能力，APP 不做本地合成。
