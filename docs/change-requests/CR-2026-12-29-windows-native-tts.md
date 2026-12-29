# 变更请求：本机 F5-TTS 迁移为 Windows 原生部署

| 项目 | 内容 |
| --- | --- |
| 变更编号 | CR-2026-12-29-001 |
| 提出日期 | 2026-12-29 |
| 状态 | 待评审 |
| 变更类型 | 部署架构调整、启动脚本、依赖清单、文档 |
| 分支 | `feat/windows-native-tts` |
| PR 标题 | `feat: 本机 F5-TTS 迁移为 Windows 原生部署（移除 WSL）` |
| 变更基线 | `main` @ `fe5aa71` |
| 关联 PR | [#6](https://github.com/SkydogRidic/VistaVoice/pull/6) |

## 1. 背景与目标

VistaVoice 的服务端、前端、SQLite、ASR 和云端豆包 TTS 原本就运行在 Windows 上，但本机开源语音合成（F5-TTS v1 Base）通过 `wsl.exe` + bash 在 WSL2 Ubuntu 中启动，需要维护第二套 Linux 环境。

本次变更的目标：

- 让本机 F5-TTS worker 作为 Windows 原生进程运行，服务端不再依赖 WSL。
- 保持 worker 的 HTTP 契约（`/health`、`/synthesize`，默认 `127.0.0.1:8770`）和现有声线数据不变。
- 让 `start-demo.ps1` / `stop-demo.ps1` 与手动开发方式使用同一套启停逻辑。
- 更新中英文 README 和依赖说明，使新机器能够按文档完成安装。

## 2. 变更内容

### 2.1 代码与脚本

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| [`backend/app/services/local_tts_launcher.py`](../../backend/app/services/local_tts_launcher.py) | 重写 | 用 `subprocess` 启动 `.venv-f5` 的 Python 子进程；pid/日志写入 `backend/data/local-tts/`；以 `/health` 判断状态；Windows 下用 `taskkill /T /F` 停止；支持 `XJ_LOCAL_TTS_PYTHON` / `voice.python` 覆盖解释器；仍支持 `voice.local_autostart`。新增命令行 `start / stop / restart / status`。 |
| [`backend/scripts/local_tts_server.py`](../../backend/scripts/local_tts_server.py) | 修改 | 删除 `_to_wsl_path()` 路径转换，直接使用 Windows 路径；默认监听地址由 `0.0.0.0` 改为 `127.0.0.1`；其余加载与合成逻辑不变。 |
| [`backend/app/services/asr.py`](../../backend/app/services/asr.py) | 修改 | 移除 `\\wsl.localhost\Ubuntu\root\Model\faster-whisper-large-v3` 模型候选路径，仅保留 `backend/models/faster-whisper-large-v3` 和显式配置。 |
| [`backend/config.yaml`](../../backend/config.yaml) | 修改 | `voice.wsl_distro` 删除；新增 `voice.python`（默认留空，即项目根 `.venv-f5`）。 |
| [`backend/requirements-f5.txt`](../../backend/requirements-f5.txt) | 新增 | Windows 推理环境完整锁版本清单（111 个包，含传递依赖）；含 Python 3.13 所需的 `audioop-lts`；不含 torch/torchaudio（由 README 单独安装 CUDA 版本）。 |
| `backend/requirements-f5-wsl.txt` | 删除 | 由 `requirements-f5.txt` 取代。 |
| `backend/scripts/local_tts_wsl.sh` | 删除 | WSL bash 启停脚本不再需要。 |
| [`start-demo.ps1`](../../start-demo.ps1) | 修改 | 1.5 节改为调用 `local_tts_launcher start`；移除 `wsl.exe` 与 `/mnt/...` 路径拼接；等待加载超时由 120s 调整为 180s；失败时提示新日志路径。 |
| [`stop-demo.ps1`](../../stop-demo.ps1) | 修改 | 改为通过 launcher 按 pidfile 停止 worker；保留按端口 + 命令行匹配的残留进程兜底清理。 |
| [`.gitignore`](../../.gitignore) | 修改 | 增加 `.venv-f5/`。 |

### 2.2 依赖与环境

- worker 使用独立虚拟环境 `.venv-f5`（推荐 Python 3.13 x64），与主后端 `.venv`（Python 3.12）隔离。
- 本次 Windows 实测环境：Windows 11、Python 3.13.5、`torch 2.12.0+cu130`、`torchaudio 2.11.0+cu130`、RTX 4060 Laptop 8GB、NVIDIA 驱动 617.71。
- `requirements-f5.txt` 由上述已验证环境的 `pip freeze` 生成，保留 111 个推理链路包并锁定版本；安装时必须带 `--no-deps`。
- `f5-tts` 声明的训练/扩展依赖（`accelerate`、`datasets`、`wandb`、`gradio`、`torchcodec` 等）无需安装，worker 已 stub trainer 并绕过官方预处理；`pip check` 对这些缺失项的提示属预期。
- Python 3.13 移除了标准库 `audioop`，`pydub` 需要 `audioop-lts`；已在清单中加入并带 `python_version >= "3.13"` 标记。

### 2.3 文档

- [`README.md`](../../README.md) 与 [`README.zh-CN.md`](../../README.zh-CN.md)：平台声明、架构图、环境要求、安装步骤（第 4 节）、运行与手动开发说明、`.venv-f5` 忽略说明均已更新。
- 文档补充了 PyTorch 镜像安装示例（`https://mirrors.nju.edu.cn/pytorch/whl/cu130/`）及 worker 日志、配置项、`pip check` 说明。
- 本变更请求文档（`docs/change-requests/CR-2026-12-29-windows-native-tts.md`）随代码一起提交，记录变更范围、验证记录、风险与回滚方案。

## 3. 行为与兼容性影响

- HTTP 接口与端口不变；主后端、前端、数据库、声线样本和模型文件均无需迁移。
- `voice.local_url` / `XJ_LOCAL_TTS_URL` 指向远程地址时，launcher 跳过本地自启动。
- worker 默认只监听回环地址，局域网设备无法直接访问 8770；这避免了 `/synthesize` 接受本机参考音频路径的接口暴露。若确实需要远程 worker，可通过 `XJ_LOCAL_TTS_HOST` 手动指定监听地址，并自行评估鉴权。
- `start-demo.ps1` 现在依赖项目根的 `.venv-f5`；环境缺失时 worker 不启动，但脚本继续启动后端与前端，文字问答不受影响。
- `start-demo.ps1` / `stop-demo.ps1` 仍以 Windows PowerShell 兼容的 UTF-8（带 BOM）保存。
- 不再支持通过 WSL 运行本机 TTS；本机 WSL 中已有的 `/root/f5-venv` 不会被本次变更删除。
- `asr` 不再自动发现 WSL 中的 faster-whisper 模型；如模型不在 `backend/models/faster-whisper-large-v3`，需要设置 `XJ_ASR_MODEL_PATH` 或 `asr.model_path`。

## 4. 验证记录

| 验证项 | 结果 |
| --- | --- |
| Windows 原生 venv 重建 | `.venv-f5` 使用 Python 3.13.5 创建；`torch 2.12.0+cu130`、`torchaudio 2.11.0+cu130`、`torch.cuda.is_available() == True` |
| F5 依赖与导入 | 安装 `requirements-f5.txt` 对应完整环境；`f5_tts.api` 在 Windows 下导入成功 |
| worker 启动 | 通过 launcher 启动，模型在 `cuda:0` 加载成功，耗时约 14 秒 |
| 语音合成 | 调用 `POST /synthesize`，24 字中文生成 4.84 秒、单声道 24000 Hz WAV（232,492 字节），耗时约 5.7 秒 |
| 启停闭环 | `start-demo.ps1 -NoBrowser -SkipPreflight` 后 `8765/health`、`8770/health`、`5174/visitor/welcome` 均返回 200；`stop-demo.ps1` 后相关端口无监听、pidfile 已清理 |
| 后端测试 | `pytest -q`：157 passed（TEMP/TMP 指向可写的 `.runtime-temp`） |
| 静态检查 | 修改的 Python 文件 `py_compile` 通过；两个 PowerShell 脚本解析错误 0；`git diff --check` 无问题 |

验证备注：

- 在不可写系统 TEMP 的代理/受限会话中，`test_admin_upload_review_search_delete_flow` 会因 SQLite 无法创建临时文件而失败；将 TEMP/TMP 指向项目内可写目录后全部通过。该现象与本次改动无关，`start-demo.ps1` 原本就会设置该环境。
- 未重新安装清单中全部 111 个包做二次 clean-room 验证；清单来自本次从空 venv 逐项安装并验证成功的环境。
- 未进行真实手机/局域网访问验证（见第 8 节）。

## 5. 已知风险与缓解

| 风险 | 缓解 |
| --- | --- |
| CUDA 版 torch/torchaudio 轮子较大（本次约 1.84 GB），PyPI 官方源或部分镜像可能超时 | README 提供国内镜像示例；下载后可用 sha256 校验；也可复用已有 CUDA 环境 |
| 受限环境中 pip 构建缓存或临时目录不可写（本次 `encodec` 构建曾报权限错误） | 将 TEMP/TMP 指向项目内可写目录后重试；README 不强制升级 pip |
| `pip check` 报告 f5-tts 缺失训练依赖，易被误判为安装失败 | `requirements-f5.txt` 头部与 README 已注明原因；实际推理加载与合成已验证 |
| 依赖未来版本漂移或与主后端 venv 冲突 | worker 使用独立 `.venv-f5`；依赖清单全部锁定版本 |
| `.venv-f5` 缺失导致无本机语音 | 启动脚本会提示；文字对话、ASR 与豆包 TTS 不受影响；按 README 第 4 节补建即可 |
| launcher 误杀其他进程 | 仅处理 pidfile 中且进程镜像名为 Python 的进程；`stop-demo.ps1` 另以端口 + 命令行双重匹配兜底 |

## 6. 部署 / 升级步骤

1. 按 README 第 4 节创建 `.venv-f5`，安装 CUDA 版 `torch` / `torchaudio`。
2. 执行 `.\.venv-f5\Scripts\python.exe -m pip install -r backend\requirements-f5.txt --no-deps`。
3. 使用 `.\.venv-f5\Scripts\python.exe -c "import torch, f5_tts, vocos; print(torch.__version__, torch.cuda.is_available())"` 自检。
4. 运行 `start-demo.ps1`，确认 `http://127.0.0.1:8770/health` 返回 `loaded: true`。
5. 在管理后台「声音库」确认本机 F5 声线可用，试听或对话验证语音输出。

## 7. 回滚方案

- 代码与配置：回退本次提交即可恢复原来的 WSL 启动器、配置项和删除的文件；模型、数据库与上传样本无需变更。
- 运维层面：保留原 WSL 环境时，可直接恢复旧版脚本/配置并用旧入口启动 worker。
- 若只需临时停用本机 F5：不启动 `.venv-f5` worker，或继续使用豆包云音色，主后端与文字功能不受影响。

## 8. 不在本次范围

- 局域网/手机访问游客端：当前 Vite 与 uvicorn 仍监听 `127.0.0.1`，前端 API 基址仍指向 `127.0.0.1:8765`，手机尚不能直接访问；本次不包含监听地址、同源代理、防火墙和 HTTPS 改造。
- 生产级 Windows 服务托管（NSSM/WinSW/任务计划等）与前端生产构建托管方式。
- 删除本机 WSL 环境或其中的 F5 虚拟环境。

## 9. 评审检查清单

- [ ] 接受“服务端不再依赖 WSL、F5 worker 使用独立 `.venv-f5`”的部署取舍。
- [ ] 确认 `backend/requirements-f5.txt` 的锁版本清单与删除的 WSL 文件均纳入本次 PR。
- [ ] 在评审环境按 README 第 4 节走一遍全新安装。
- [ ] 运行 `start-demo.ps1` / `stop-demo.ps1`，确认 worker 启停与日志位置符合预期。
- [ ] 试听一条本机 F5 声线，确认 Windows 原生合成音质与之前一致。
- [ ] 确认 `127.0.0.1:8770` 仅本机可访问符合安全预期。
- [ ] 确认局域网/移动端访问另行排期。
