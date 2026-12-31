# 第四阶段 · 管理端回归与桌面适配（第 23 项）

> 对照 [feature-roadmap.md](../feature-roadmap.md) 第 23 项。
> 管理端沿用 `frontend/` 的管理后台页面，由 Tauri 2 装入 Windows 安装包；不内嵌 API/数据库。

## 1. 本次改动

| 位置 | 改动 |
| --- | --- |
| `frontend/src/styles.css` | 新增 1120/940 宽度断点与 700 高度断点：侧栏从 232px 收窄到 178/158px、导航行高收紧、内容区间距缩小；880×560 最小窗口仍保留侧栏且无横向溢出 |
| `frontend/src/admin/AdminLayout.tsx` | 顶栏下方增加服务器不可达横幅（保留会话、有「重试连接」；成功后重新加载当前页）；侧栏与顶栏布局不变 |
| `frontend/src/api/http.ts` | 网络失败统一转换为可读的 `ApiError(0, “需要联网：无法连接服务器…”）`，请求超时/断网不再抛出浏览器原文 |
| `frontend/src/auth/AuthContext.tsx` | 启动校验 `/api/admin/me` 时，只有服务器明确拒绝令牌才清除会话；网络不可达时保留 sessionStorage 登录态，页面显示可读错误 |
| `apps/desktop/src-tauri/tauri.conf.json` | 版本 1.0.0、最小窗口 880×560、居中显示、NSIS `perMachine` 按机器安装（UAC 提权）、简体中文安装界面、内嵌 WebView2 Bootstrapper |
| `apps/desktop/src-tauri/Cargo.toml` | crate 版本 1.0.0 |
| `apps/desktop/scripts/build-desktop.ps1`、`apps/desktop/package.json` | 一键构建（自动处理 Windows TEMP 不可写问题、定位 cargo、复制安装包到 `release/`） |

服务器地址切换、健康检查、管理员登录、重新登录沿用第一阶段已有的「服务器设置」页：切换地址后页面按新地址重新加载数据，管理员需重新登录。

## 2. DPI/窗口尺寸适配策略

Windows 显示缩放 100%/125%/150% 时，1360×860 的 Tauri 窗口对应约：

| 缩放 | 逻辑 CSS 视口 | 使用的断点 |
| --- | --- | --- |
| 100% | 1360×860 | 默认布局 |
| 125% | 1088×688 | `max-width:1120` + `max-height:700` |
| 150% | 907×573 | `max-width:940` + `max-height:700` |
| 最小窗口 | 880×560 | 侧栏 158px + 内容区自适应 |

- 侧栏在各尺寸都保留，不强制折叠为 0；桌面端不使用移动抽屉（移动抽屉只在 ≤760px 出现）。
- 卡片内的宽表格在卡片内部横向滚动（`overflow-x:auto`），页面本身不产生横向滚动条。
- 卡片/工具栏使用 `min-width:0` 与换行，内联固定宽度控件在窄宽度下换行或由卡片内部滚动兜底。
- 弹窗 `max-height:86vh` 内部滚动，小高度下操作按钮仍可见。

## 3. 验证记录

浏览器冒烟脚本 `frontend/test/phase4-ui-check.mjs` 使用真实 FastAPI + 临时 SQLite + 前端生产构建，
在 Edge headless 中检查 4 个视口 × 6 个管理端页面（运营总览、知识库、资料导入、景区与素材、模型设置、系统管理）：

| 视口 | 结果 |
| --- | --- |
| 1360×860（100%） | 6 页全部无横向溢出，侧栏可见 |
| 1088×688（125%） | 6 页全部无横向溢出，顶栏高约 55px，侧栏可见 |
| 907×573（150%） | 6 页全部无横向溢出，侧栏可见 |
| 880×560（最小窗口） | 6 页全部无横向溢出，侧栏可见 |

同时验证：将 API 请求拦截为失败后，在运营总览切换统计周期触发请求失败 → 管理端显示
“无法连接服务器…”横幅且 URL 仍为 `/admin/dashboard`（未被踢回登录页）→ 恢复请求后点击
「重试连接」→ 页面重新加载并恢复运营总览。截图：

- [phase4-admin-dashboard-125.png](./phase4-admin-dashboard-125.png)
- [phase4-admin-dashboard-150.png](./phase4-admin-dashboard-150.png)
- [phase4-admin-imports-150.png](./phase4-admin-imports-150.png)
- [phase4-admin-offline.png](./phase4-admin-offline.png)（弱网横幅）

Tauri 安装包已在本机实际构建成功：

```powershell
powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1
```

输出：`release/VistaVoice-Admin-1.0.0-release-x64-setup.exe`（详见 [packaging.md](./packaging.md)）。

> 说明：本次为无真实桌面的自动化会话，未对 Tauri 窗口做人工点击/登录冒烟；页面布局与弱网逻辑由
> Edge 浏览器同版本 WebView2 内核在相同逻辑视口下验证。真机/真实 Windows 桌面复验项见
> [e2e-checklist.md](./e2e-checklist.md)。

## 4. 安装/首次连接步骤

1. 双击 `VistaVoice-Admin-<版本>-x64-setup.exe`，在 UAC 提示中允许管理员提权（安装到 Program Files，所有用户可用），桌面/开始菜单出现 VistaVoice。
2. 首次启动若尚未配置服务器，会进入「连接 VistaVoice 服务器」页；填写 `http(s)://<服务器地址>`，
   点击「检测连通性」→「保存并进入」。
3. 管理员账号登录；默认演示账号 `admin / admin`（部署时请修改/重置）。
4. 在侧栏「服务器设置」可切换服务器；切换后重新登录即可。
5. 断网/服务器停机时保留登录态并显示可读横幅；恢复后点击「重试连接」。
