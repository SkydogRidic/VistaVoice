# VistaVoice 管理端 Windows 壳（Tauri 2）

复用 `../../frontend` 的管理后台页面，不内嵌 FastAPI/数据库。

前置：Rust stable、MSVC Build Tools、WebView2 Runtime。国内网络可将 Cargo 源切换到
rsproxy/清华镜像（本仓库不提交个人 Cargo 配置）；Gradle 见移动端同目录说明。

```powershell
npm install
npm run dev          # 开发调试（自动运行 frontend 的 npm run dev）
npm run build:debug  # 生成调试安装包，输出在 src-tauri/target/debug/bundle
npm run build        # 生成 NSIS 安装包
```

启动后在“服务器设置”填写远程服务器地址（如 `http://<局域网IP>:8765`）并做健康检查，
然后使用管理员账号登录；现有知识库、声音库、模型设置、报告、系统管理等页面都在同一个
WebView 内复用。生产部署时把 `VV_CORS_ORIGINS` 设为 `http://tauri.localhost,
https://tauri.localhost` 等实际来源（或在反向代理统一域名）。

更多说明见 [docs/phase1/app-shells.md](../../docs/phase1/app-shells.md)。
