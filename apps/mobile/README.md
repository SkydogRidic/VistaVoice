# VistaVoice 游客端 Android 壳（Capacitor）

复用 `../../frontend` 的构建产物，不内嵌 FastAPI/数据库，不做本地 ASR/TTS/LLM。

```powershell
npm install
npm run sync:android       # 先构建 frontend/dist，再 cap sync
npm run build:debug        # 需要 ANDROID_HOME + JDK；输出 app/build/outputs/apk/debug/app-debug.apk
npm run open:android       # 用 Android Studio 打开
```

首次安装且未预置非回环 `VITE_API_BASE` 时，会先进入服务器配置页：填写
`http://<局域网IP>:8765`（模拟器访问宿主机可用 `http://10.0.2.2:8765`），
先点“检测连通性”，通过后保存并进入游客端首页。地址保存在设备 `localStorage`，重启 APP 不丢失。
Android 原生访客界面不显示服务器设置和管理端入口；需要更换服务器时，清除应用数据后重启进入首次配置页。

调试包允许局域网 HTTP（`network_security_config.xml` 由 `server.cleartext: true`
生成）；正式包在第四阶段切换 HTTPS。权限声明为 `INTERNET`、`RECORD_AUDIO` 与录音路由所需的
普通权限 `MODIFY_AUDIO_SETTINGS`，不申请定位。

英文/完整步骤与真机验证记录见 [docs/phase1/app-shells.md](../../docs/phase1/app-shells.md)。
