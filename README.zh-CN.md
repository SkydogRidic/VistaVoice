# VistaVoice — 景区 AI 数字人导游

[English](README.md) | 简体中文

VistaVoice 是一个可本机运行的参考项目：把景区知识库问答、RAG、多轮流式对话、路线规划、语音输入、本机语音合成和 Live2D 数字人讲解整合在一套 FastAPI + React 应用里。

> **支持平台：** Windows 10/11（服务端、前端与本机 TTS 均为 Windows 原生运行）+ 支持 WebGL2 的现代浏览器。本机 F5-TTS 强烈建议使用 NVIDIA GPU，但不依赖 WSL。

## 项目来源与数据说明

本项目的数据与任务背景源于作者团队完成第十五届“中国软件杯”大学生软件设计大赛赛题 **A5「景区导览服务 AI 数字人」** 的实践（相关参赛作品获全国三等奖）。**本仓库不是参赛提交作品**，而是在该赛题基础上继续开发的独立开源项目，不代表大赛组委会或出题企业的立场，也不表示其认可或背书。

演示所用的 `backend/seed/` 景区资料和游客行为数据，来自大赛官方公开的[示范景区公开资料包](https://www.cnsoftbei.com/uploadfile/2026/0323/20260323113204906.zip)（赛题介绍见 [A5 赛题页面](https://www.cnsoftbei.com/content-3-1245-1.html)）。这些数据的相关权利归原权利人所有，本项目仅将其用于学习、研究和技术演示，不对其主张著作权或授予额外许可。如权利人认为本仓库的使用方式不妥，请联系我们处理。

## 功能特性

- **多景区 RAG**：每个景区有独立知识库，支持文档上传、切块、审核、版本、检索和引用来源。演示数据包括灵山胜境和拈花湾禅意小镇。
- **流式 AI 对话**：`POST /api/public/ask/stream`（SSE），带会话历史；模型自己决定这一轮要不要查知识库、查什么，再据此作答。
- **单轮问答接口**：`POST /api/public/ask`，用于简单接入和评测。
- **数字人**：每个景区可从 4 款官方 Live2D 示例角色（Haru、Hiyori、Natori、Mark）中选择，带自动眨眼、呼吸、物理、动作和由音频驱动的口型。
- **语音输出**：Windows 原生虚拟环境里的本机 F5-TTS v1 Base worker，支持零样本声音克隆；另可选豆包声音复刻。上传 WAV 后会用本机 faster-whisper 自动识别参考文字（保存前可修改），不需要手写文字稿。每条声线独立保存并绑定到景区。
- **语音输入**：浏览器录音 → 本机 faster-whisper large-v3 转写 → 可编辑文本 → 发送。
- **游客端体验**：欢迎页、对话、路线推荐与讲解播放、景点详情和定位助手。
- **管理后台**：模型设置、声音库、技能/人设、知识库、报告、数据大屏和审计等。
- **技能 / 人设**：讲解员的基础系统提示词是 `backend/skills/guide-persona/` 下的普通可编辑文件。

## 架构

```text
浏览器（React + TypeScript + Vite）
  ├─ 游客端：welcome / chat / route / locate / POI
  └─ 管理后台：/admin/*
          │  REST + SSE
          ▼
FastAPI 后端（backend/app/） ───── PostgreSQL（正式/联调，Alembic）/ SQLite（本地回归，backend/data/xiaojuan.db）
  ├─ 检索 + RAG + 对话编排
  ├─ 大模型：任意 OpenAI 兼容接口（默认 DeepSeek）
  ├─ F5-TTS worker（Windows 原生 .venv-f5，CUDA 或 CPU，http://127.0.0.1:8770）
  ├─ faster-whisper 语音识别（CPU）
└─ 可选豆包 TTS
```

| 部分 | 位置 |
| --- | --- |
| 后端 API | `backend/app/` |
| 前端 | `frontend/src/` |
| 种子数据 | `backend/seed/` |
| 讲解员提示词 | `backend/skills/guide-persona/` |
| 评测 | `backend/eval/` |
| 测试 | `backend/tests/`、`frontend/test/` |

## 环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10/11 x64 |
| Python | 主后端 3.12 x64；本机 F5-TTS 使用单独的 3.13 x64 虚拟环境（`.venv-f5`） |
| GPU（可选） | NVIDIA GPU 与可用的较新驱动；只有本机 F5-TTS 需要，无 GPU 时仍可用 CPU 运行但很慢 |
| Node.js | 20 以上（实测 24.14.1 / npm 11.11.0）；Android 打包的 Capacitor CLI 9 需要 24 以上 |
| 浏览器 | Edge 或 Chrome，支持 WebGL2 |
| 磁盘 | 约 10–15 GB 空余，给模型、两个虚拟环境和依赖 |
| 网络 | 需要下载 Python/npm 包、模型，并访问外部大模型 API |

本机 F5-TTS worker 在独立的 Windows 虚拟环境 `.venv-f5` 里运行，需要带 CUDA 的 PyTorch 才有可用的合成速度。只用文字问答、或改用豆包云音色时，不依赖这个 worker。

## 安装配置（Windows 原生）

以下 PowerShell 命令在项目根目录执行。若 PowerShell 禁止执行脚本，可用 `powershell -ExecutionPolicy Bypass -File ...`，或在当前会话调整执行策略。

### 1. Windows Python 环境

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

`backend/requirements.txt` 包含 FastAPI、OpenAI 客户端、文档解析、`faster-whisper` 和 PyAV `<16`。只有把向量提供方切换为 `bge` 时才需要可选的 `sentence-transformers`。

### 2. 前端依赖

```powershell
cd frontend
npm ci
cd ..
```

只有需要覆盖后端地址或渲染器设置时，才把 `frontend/.env.example` 复制为 `frontend/.env.local`。

### 3. 模型

模型权重不随仓库提交，需要从上游项目下载并放到以下目录。

#### F5-TTS v1 Base（本机语音合成）

- 代码：<https://github.com/SWivid/F5-TTS>（MIT）
- 权重：<https://huggingface.co/SWivid/F5-TTS> —— `F5TTS_v1_Base/model_1250000.safetensors` 和 `F5TTS_v1_Base/vocab.txt`（权重是 **CC-BY-NC-4.0**，见[许可证](#许可证与第三方声明)）
- ModelScope 镜像：<https://www.modelscope.cn/models/SWivid/F5-TTS_Emilia-ZH-EN>
- Vocos 声码器：<https://huggingface.co/charactr/vocos-mel-24khz>（MIT）

使用 Hugging Face CLI（先在虚拟环境安装 `huggingface_hub`）：

```powershell
.\.venv\Scripts\hf.exe download SWivid/F5-TTS F5TTS_v1_Base/model_1250000.safetensors F5TTS_v1_Base/vocab.txt --local-dir backend\models\f5-tts
Move-Item backend\models\f5-tts\F5TTS_v1_Base\model_1250000.safetensors backend\models\f5-tts\
Move-Item backend\models\f5-tts\F5TTS_v1_Base\vocab.txt backend\models\f5-tts\
Remove-Item backend\models\f5-tts\F5TTS_v1_Base -Recurse
.\.venv\Scripts\hf.exe download charactr/vocos-mel-24khz --local-dir backend\models\f5-tts\vocos-mel-24khz
```

期望的目录结构：

```text
backend/models/f5-tts/
├─ model_1250000.safetensors
├─ vocab.txt
└─ vocos-mel-24khz/
   ├─ config.yaml
   └─ pytorch_model.bin
```

如果 Hugging Face 无法访问，可用上面的 ModelScope 入口或可信的 Hugging Face 镜像；下载后仍按同样路径放置（去掉 `F5TTS_v1_Base/` 前缀）。

#### faster-whisper large-v3（语音识别）

- 模型：<https://huggingface.co/Systran/faster-whisper-large-v3>（MIT；由 `openai/whisper-large-v3` 转换为 CTranslate2 格式）

```powershell
.\.venv\Scripts\hf.exe download Systran/faster-whisper-large-v3 --local-dir backend\models\faster-whisper-large-v3
```

该目录需要 `config.json`、`model.bin`、`tokenizer.json`、`vocabulary.json` 和 `preprocessor_config.json`。如果放在别处，设置 `XJ_ASR_MODEL_PATH` 或 `asr.model_path`。

### 4. 本机 F5-TTS worker（Windows 原生）

worker 是独立的 Python 进程，使用单独虚拟环境（不要和主后端共用），由主后端通过 HTTP（默认 `127.0.0.1:8770`）调用；不需要 WSL。

```powershell
# 在项目根目录执行；worker 建议用 Python 3.13 x64。
py -3.13 -m venv .venv-f5
.\.venv-f5\Scripts\python.exe -m pip install --upgrade pip

# 先装带 CUDA 的 torch / torchaudio（按你的显卡驱动选择 CUDA 版本索引）。
# 本项目实测环境：Windows 11 / Python 3.13.5 / torch 2.12.0+cu130 / torchaudio 2.11.0+cu130 / RTX 4060 Laptop 8 GB。
.\.venv-f5\Scripts\python.exe -m pip install torch==2.12.0 torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cu130
# 如果 download.pytorch.org 访问慢，可换镜像（需要支持 pip 索引格式）：
# .\.venv-f5\Scripts\python.exe -m pip install torch==2.12.0 torchaudio==2.11.0 --index-url https://mirrors.nju.edu.cn/pytorch/whl/cu130/

# 再装 F5 推理依赖（--no-deps：保留上面已装好的 CUDA 版 torch）。
.\.venv-f5\Scripts\python.exe -m pip install -r backend\requirements-f5.txt --no-deps
```

自检：

```powershell
.\.venv-f5\Scripts\python.exe -c "import torch, f5_tts, vocos; print(torch.__version__, torch.cuda.is_available())"
```

有 NVIDIA GPU 时应输出 `2.12.0+cu130 True`。没有 CUDA 时也可以设置 `XJ_LOCAL_TTS_DEVICE=cpu` 后再启动 worker，但合成会非常慢。

说明：

- 一键脚本会自动启动 worker；手动启停可在 `backend/` 运行 `..\.venv\Scripts\python.exe -m app.services.local_tts_launcher start`（也支持 `stop` / `restart` / `status`）。
- worker 默认只监听 `127.0.0.1:8770`，日志在 `backend\data\local-tts\worker.log`。
- `backend\requirements-f5.txt` 是含传递依赖的完整锁版本清单（Python 3.13 额外需要 `audioop-lts`），安装时必须带 `--no-deps`。`f5-tts` 声明的训练/扩展依赖（`accelerate`、`datasets`、`wandb`、`gradio`、`torchcodec` 等）不需要安装，`pip check` 对这些缺失项的提示可以忽略。
- `XJ_LOCAL_TTS_PYTHON` 或 `config.yaml` 的 `voice.python` 可以覆盖 worker 的 Python 路径；`XJ_LOCAL_TTS_URL` 或 `voice.local_url` 可以覆盖后端使用的 worker 地址（指向远程地址时不会在本地自启动）。
- 如果希望由主后端进程的生命周期自动启停 worker，把 `voice.local_autostart` 设为 `true`；默认 `false`，由 `start-demo.ps1` 负责启动。
- worker 不可用时，前端和文字对话仍可启动；Live2D 不会有声音。

### 5. 配置

主配置是 `backend/config.yaml`。仓库中的这份文件只含占位值。

- **大模型**：设置 `llm.api_base`、`llm.model`；密钥在后台 `/admin/models` 填写，或通过环境变量 `XJ_LLM_API_KEY` 提供。后台保存会写入 `backend/data/runtime_settings.json`，该文件被 `.gitignore` 忽略，并覆盖 `config.yaml` 中对应项。
- **默认管理员**：`admin / admin`（首次初始化数据库时创建）。正式使用前请修改 `config.yaml` 的 `app.admin_user`、`app.admin_password` 和 `app.secret`。
- **可选豆包声音**：在 `/admin/voices` 配置，或设置 `DOUBAO_TTS_API_KEY` / `DOUBAO_TTS_APP_ID` / `DOUBAO_TTS_ACCESS_TOKEN`。本机 F5 路线不需要豆包。训练新音色时，后台界面把两种计费方式分开显示：**预付费**必须填写在火山引擎购买的音色槽位 ID（`S_...`）；**后付费**留空槽位 ID，后端会自动生成 `xjvoice_...` 自定义 speaker ID。后付费需要先在火山引擎控制台开通声音复刻 2.0 和后付费音色服务。
- **自定义配置路径**：设置 `XJ_CONFIG` 指向另一份 YAML。
- **语音 / ASR 路径**：`asr.model_path` 或 `XJ_ASR_MODEL_PATH` 指定 whisper 模型；`voice.local_url` 或 `XJ_LOCAL_TTS_URL` 指定 worker 地址。

没有配置大模型密钥时，单轮问答接口会退回抽取式回答（根据检索到的片段拼出答案），应用仍可启动。

### 6. 运行

```powershell
powershell -ExecutionPolicy Bypass -File .\start-demo.ps1
```

或者直接双击 `start-demo.bat`。脚本会启动后端、Windows 原生的 F5 worker 和 Vite 前端；如果 `backend/data/xiaojuan.db` 不存在，会调用 `backend/scripts/seed.py` 导入 `backend/seed/` 里的示例数据。

首次运行会：

- 在 `backend/data/xiaojuan.db` 创建数据库。
- 导入两个演示景区、两份景区示例文档，以及演示游客行为数据 `景点景区旅游数据行为分析数据.xlsx`（50,000 条游客记录、140,447 条访问记录，包含 `user_nickname`、`age`、`gender` 等字段）。再分发前请确认数据来源与使用条款。
- 仓库中不包含凭据或私人档案。

地址：

| 入口 | URL |
| --- | --- |
| 入口选择页 | <http://127.0.0.1:5174/> |
| 游客端 | <http://127.0.0.1:5174/visitor/welcome> |
| 对话 | <http://127.0.0.1:5174/visitor/chat> |
| 管理后台 | <http://127.0.0.1:5174/admin/login> |
| 后端 API 文档 | <http://127.0.0.1:8765/docs> |
| 技能与人设 | <http://127.0.0.1:5174/admin/skills> |

停止演示：双击 `stop-demo.bat`，或运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\stop-demo.ps1
```

手动开发时，可在 `backend/` 运行 `uvicorn app.main:app --host 0.0.0.0 --port 8765`，在 `frontend/` 运行 `npm run dev`；需要语音时，在 `backend/` 运行 `..\.venv\Scripts\python.exe -m app.services.local_tts_launcher start`（或把 `voice.local_autostart` 设为 `true`）。

### 本机测试启动脚本（游客端 + 管理端，默认不启动 TTS worker）

想在自己电脑上快速测试当前游客端和管理端，可直接运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1
# 或双击 start-local-test.bat
```

脚本会在 `8765` 启动后端 API、在 `5174` 启动 Vite 前端，等待就绪后打印本机/局域网地址（带网卡名）并打开入口页。数据库沿用现有 `backend/.env` / `VV_*` 配置：默认复用 `backend/data/xiaojuan.db`，配置了 PostgreSQL 就自动使用 PostgreSQL。

默认不启动 F5-TTS worker，避免等待本地语音模型；需要时可加 `-WithTts`。停止：

```powershell
.\start-local-test.bat -Stop
# 或
powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1 -Stop
```

日志在 `.runtime-temp\local-test-backend.*.log` / `local-test-frontend.*.log`。

## 第一阶段：PostgreSQL、远程壳、游客账号与试聊额度

第一阶段（路线图第 1–6 项）说明见 [docs/phase1/](./docs/phase1/)：

- [contracts.md](./docs/phase1/contracts.md)：冻结的 OpenAPI 契约、鉴权 scope、错误格式、音频限制、运行时服务器地址规则；机器可读契约 [openapi.json](./docs/phase1/openapi.json)，生成的 TypeScript 类型在 `frontend/src/api/schema.d.ts`。
- [data-model.md](./docs/phase1/data-model.md)：PostgreSQL 实体/约束、游客账号、试聊额度与旧素材映射。
- [postgres.md](./docs/phase1/postgres.md)：Docker 本机 PostgreSQL、Alembic、SQLite → PostgreSQL 迁移（dry-run、可重复导入、行数/抽样核对、备份与回滚）。
- [app-shells.md](./docs/phase1/app-shells.md)：Capacitor Android 游客端与 Tauri 2 Windows 管理端壳。
- [acceptance.md](./docs/phase1/acceptance.md)：可重复执行的第一阶段验收清单。

全新环境启动 PostgreSQL 与迁移：

```powershell
# 1) 本机 PostgreSQL 16（需要 Docker Desktop；也可使用已有 PostgreSQL 实例）
powershell -ExecutionPolicy Bypass -File .\deploy\dev\postgres-compose.ps1

# 2) 配置并迁移（把 backend/.env.example 复制为 backend/.env）
cd backend
$env:VV_DATABASE_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice"
..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --dry-run
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8765
```

`GET /health` 返回 `database: "postgresql"`。`VV_HOST`、`VV_PORT`、`VV_JWT_SECRET`、
`VV_PUBLIC_BASE_URL`、`VV_CORS_ORIGINS`、`VV_UPLOAD_DIR`、`VV_TRIAL_DAILY_LIMIT`
可不改代码覆盖 `config.yaml`；未设置 `VV_DATABASE_URL` 时继续使用 SQLite 做本地回归。

游客账号接口在 `/api/auth/guest/*`（注册/登录/刷新/登出/me），与管理员令牌隔离。
匿名文字问答按设备 + IP + 自然日计数（默认 3 条，可在管理后台“系统管理 → 试聊额度”修改），
登录游客不受限制；语音识别/合成要求游客登录。旧网页游客流程保留。React 端新增
“服务器设置”页（健康检查 + `localStorage` 持久化地址）、游客登录/注册弹窗、剩余额度显示、
管理端游客账号管理页。

APP 壳复用 `frontend/`：

```powershell
cd apps\mobile  ; npm install ; npm run sync:android   # 之后构建 Android debug APK
cd ..\desktop   ; npm install ; npm run dev           # Tauri 管理端壳
```

两端 APP 都不内嵌服务端/数据库；手机需与服务器同一局域网，并在“服务器设置”填写
`http://<局域网IP>:8765`。调试包允许明文 HTTP，正式包要求 HTTPS（第四阶段）。

## 第二阶段：景区素材、我的导游与文本对话

第二阶段（路线图第 7–14 项）说明见 [docs/phase2/](./docs/phase2/)：

- [contracts.md](./docs/phase2/contracts.md)：景区背景/主题、形象/性格/声线目录、景区可用范围与默认组合、
  游客“我的导游”配置、声线试听、按账号聊天历史的接口；机器可读契约
  [openapi.json](./docs/phase2/openapi.json)（103 条路径），TypeScript 类型由它生成。
- [data-model.md](./docs/phase2/data-model.md)：`scenic_area`/`voice_profile`/`qa_log` 新增列、
  `guest_guide_config` 新表，以及 Alembic `0002_phase2_guide` 的迁移、备份与回滚说明。
- [acceptance.md](./docs/phase2/acceptance.md)：自动化回归结果与第 7–14 项验收清单。
- [android-test-report.md](./docs/phase2/android-test-report.md)：HONOR 70（Android 14）真机验证记录与截图。

管理端新增「景区与素材」页（`/admin/scenic`）：编辑景区信息、上传/替换/删除背景图、设置主题色；
维护 4 款官方形象与性格目录；为每个景区勾选可用形象/声线/性格并设置默认组合。「声音库」新增声线启停与
本机测试/对外用途标识。游客端新增「我的导游」页（`/visitor/guide`）：匿名选择存本机，登录后按
账号+景区保存并跨设备恢复；首页/对话使用所选 Live2D 形象、性格与景区背景/主题；对话页「历史」弹窗
可恢复、切换或删除账号聊天记录。启动方式与第一阶段相同；PostgreSQL 启动时会自动执行 `0002` 迁移，
SQLite 老库启动时自动补列建表。

## 第三阶段：路线与手动定位、服务器端语音、资料自动导入

第三阶段（路线图第 15–21 项）说明见 [docs/phase3/](./docs/phase3/)：

- [contracts.md](./docs/phase3/contracts.md)：路线/定位记录的账号与设备关联（`routes/mine`、
  `locate/history`）、ASR 音频格式与上限、回答语音 `POST /api/public/voice/answer`
  （所选声线、字数截断响应头、超时/重试/F5 并发队列）、管理端资料自动导入任务/草稿/审核/发布接口；
  机器可读契约 [openapi.json](./docs/phase3/openapi.json)（118 条路径），TypeScript 类型由它生成。
- [data-model.md](./docs/phase3/data-model.md)：`route_plan` 新增 `guest_user_id/device_id`，
  新增 `locate_log`、`import_task`、`import_draft` 表，以及 Alembic `0003_phase3_voice_import`
  的迁移、备份与回滚说明。
- [acceptance.md](./docs/phase3/acceptance.md)：自动化回归、浏览器冒烟结果与第 15–21 项验收清单。

游客端：「路线规划」页新增“最近路线”可恢复上次讲解；「探索景点」的按路线定位改为从最近路线选择，
并展示最近定位记录（登录账号跨设备同步）。语音提问录音上传服务器 ASR 识别；对话回答与路线讲解
改用 `/api/public/voice/answer`，按「我的导游」当前生效声线合成并驱动 Live2D 口型。
管理端新增「资料导入」页（`/admin/imports`）：先选景区上传 `.docx/.xlsx/.csv/.md/.txt`
或带文本层 `.pdf`，后台 worker 调用服务器配置的大模型生成知识块/景点/演出场次草稿，管理员可编辑、
拆分、合并、丢弃后确认发布；发布在单事务内写入知识库/景点/演出并向量化，失败整体回滚、重复发布幂等。
原有手工知识库上传与游客行为 Excel 明细表入口保持不变。新增依赖 `pypdf>=4.0`；新增配置项
`voice.*`（回答字数上限/超时/重试/F5 并发队列）与 `imports.*`（文件上限/分段/worker）见
`backend/config.yaml`。启动方式不变；PostgreSQL 启动时自动执行 `0003` 迁移，SQLite 老库启动自动补列建表。

## 第四阶段：离线弱网、桌面适配、打包部署与首版验收

第四阶段（路线图第 22–27 项）说明见 [docs/phase4/](./docs/phase4/)：

- [offline.md](./docs/phase4/offline.md)：游客端在线优先的离线缓存（景区/目录/导游素材/景点资料/账号搭配/背景图）、
  离线横幅与「需要联网」守卫、网络恢复自动刷新、「我的」页缓存管理；不缓存 AI/语音、不做本地模型。
- [desktop.md](./docs/phase4/desktop.md)：管理端 100%–150% DPI 与 880×560 最小窗口布局、服务器不可达横幅与会话保留。
- [packaging.md](./docs/phase4/packaging.md)：Android 品牌图标/启动页、debug（允许局域网 HTTP）/release（要求 HTTPS、正式签名）
  APK、Windows NSIS 安装包（按机器安装，需 UAC 提权；内嵌 WebView2 Bootstrapper）构建与安装说明。
- [deployment.md](./docs/phase4/deployment.md)：本机/局域网一键启动 `deploy\dev\start-lan.ps1`；生产
  `deploy/prod/docker-compose.yml`（PostgreSQL → migrate → api + 独立导入 worker → nginx 同源 web，
  可选 Caddy HTTPS）、环境变量、备份恢复与从本机迁移到云服务器。
- [contracts.md](./docs/phase4/contracts.md)：API 版本 0.5.0（无路径/请求/响应契约变更，118 条路径），
  新增部署环境变量与离线客户端 key；机器可读契约 [openapi.json](./docs/phase4/openapi.json)。
- [acceptance.md](./docs/phase4/acceptance.md)、[e2e-checklist.md](./docs/phase4/e2e-checklist.md)：自动化/打包/部署
  验证记录与首版端到端验收清单（含本轮未完成、上线前需真机/真实域名/真实凭证补做的项目）。

快速入口：

```powershell
# 本机/局域网（自动设置 PUBLIC_BASE_URL 并打印手机可填写的地址；-WithTts 启动本机 F5，-WithPostgres 用 Docker PG）
powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1

# Android（debug 允许局域网 HTTP；release 要求 HTTPS，需先 init-release-keystore.ps1）
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode debug
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode release

# Windows 管理端安装包（NSIS，输出到 release\）
powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1

# 生产 Docker（Linux；先复制 deploy/prod/.env.example 为 .env 并改密钥/域名；HTTPS 加 --profile https）
cd deploy\prod ; docker compose up -d --build
```

构建产物（debug/release APK、Windows 安装包）输出到仓库根目录 `release/`（已 gitignore，不提交）。
CI 工作流 `.github/workflows/ci.yml` 覆盖后端测试、前端检查/单测/构建、Android debug 打包、
Windows 安装包构建与 Docker 镜像构建检查。

## 数字人形象

打开 `/admin/avatar`，选择景区，然后从 4 款内置 Live2D 角色中选择：

- **Haru** — 女，职业接待（推荐名称：小娟）
- **Hiyori** — 女，亲和/学院风（推荐名称：日和）
- **Natori** — 男，正式西装/司仪风（推荐名称：名执）
- **Mark** — 男，卡通风（推荐名称：马克）

点选角色会预填推荐名称、开场白和语速，仍可修改；点「保存」后写入该景区。每个景区的选择独立保存。声线绑定仍在 `/admin/voices` 管理。

Live2D 示例模型文件**不随本仓库再分发**（Live2D Free Material License 限制再分发素材本身）。克隆项目后运行一次脚本，下载官方 runtime 文件和预览图到被 Git 忽略的 `frontend/public/avatar/live2d/models/`、`frontend/public/avatar/live2d/previews/`：

```powershell
powershell -ExecutionPolicy Bypass -File .\download-avatar-models.ps1
```

也可以双击 `download-avatar-models.bat`。脚本从 Live2D 官方的样例数据服务器下载；使用即表示同意 [Live2D 无偿提供素材使用授权协议](https://www.live2d.com/eula/live2d-free-material-license-agreement_cn.html) 和 [Live2D Cubism 示例数据利用条件](https://www.live2d.com/eula/live2d-sample-model-terms_cn.html)。如果 Vite 已启动，下载后重启 dev server 再刷新页面。

## 修改讲解员人设

基础系统提示词是普通的 skill 文件，不在 Python 代码里：

- `backend/skills/guide-persona/SKILL.md`：多轮对话提示词，包含 `{area}` 占位符，会替换为景区名。
- `backend/skills/guide-persona/ask.md`：单轮 `/ask` 提示词。

这两个文件每次请求都会重新读取，改完下一次请求即生效。请保留 `SKILL.md` frontmatter 中的 `kind: persona`。还可以在 `backend/skills/<name>/SKILL.md` 添加自己的本地技能，并在 `/admin/skills` 里启用；启用的技能会作为风格补充追加。私人 `juan` 人设不包含在公开仓库中（已写入 `.gitignore`）。

## 测试

```powershell
# 后端
cd backend
..\.venv\Scripts\python.exe -m pytest -q

# 前端
cd ..\frontend
npm run typecheck
npm test
npm run build
```

`npm test` 运行 Vitest 单元测试。`frontend/test/` 里的浏览器验收脚本是可选的，需要演示服务正在运行并安装 Microsoft Edge；截图输出到被忽略的 `frontend/test-output/`。

### 评测

`backend/eval/` 包含评测 harness、金标题和对话脚本：

```powershell
cd backend
..\.venv\Scripts\python.exe scripts\eval_llm.py --show
..\.venv\Scripts\python.exe scripts\eval_chat.py --show
```

这些脚本会调用已配置的真实大模型，不属于离线单元测试。生成的报告由 `.gitignore` 忽略。

## 目录结构

```text
.
├─ README.md / README.zh-CN.md
├─ LICENSE
├─ start-demo.ps1 / stop-demo.ps1 / download-avatar-models.ps1 / *.bat
├─ backend/
│  ├─ app/                 FastAPI 应用：路由、服务、schema
│  ├─ scripts/             seed、F5 worker、评测脚本
│  ├─ seed/                景区示例 DOCX + 演示游客行为 XLSX
│  ├─ skills/guide-persona/  可编辑的讲解员基础人设
│  ├─ eval/                评测 harness 与金标
│  ├─ tests/               pytest 用例
│  └─ config.yaml / requirements*.txt
├─ frontend/
│  ├─ src/                 React 页面、API 客户端、数字人和管理后台
│  ├─ public/avatar/       Live2D Core + 本机下载的模型/预览图
│  └─ test/                可选 Playwright 浏览器验收
└─ samples/                本机声音样本（Git 忽略）
```

本机/生成内容（`.venv/`、`.venv-f5/`、`backend/data/`、`backend/models/`、`samples/`、`frontend/node_modules/`、`frontend/dist/`、`backend/skills/juan/`）均已写入 `.gitignore`。

## 安全与隐私

本项目遵循开源项目的常规做法：**提交模板，不提交密钥和个人数据。**

- 不要提交 `backend/data/runtime_settings.json`、数据库、上传的声线样本、`.env.local` 或私人人设。它们都在 `.gitignore` 里。
- 密钥可通过 `XJ_LLM_API_KEY` / `DOUBAO_TTS_*` 或管理后台提供；管理后台保存的值写入被忽略的运行时配置文件。
- 如果凭据曾经公开或 push 出去，要视为已泄露：立即撤销并轮换，必要时从 Git 历史中清除（例如 `git filter-repo`）。
- 演示默认账号（`admin / admin`）、进程内限流和输入防护仅适合本地演示，不能当作公网安全加固方案。
- 只克隆你有权使用的录音。仓库内的种子数据来自赛题公开资料包，来源与权利说明见「项目来源与数据说明」。

## 许可证与第三方声明

项目源代码使用 **MIT License**，见 [LICENSE](LICENSE)。Copyright (c) 2026 VistaVoice contributors。

该许可证不覆盖第三方组件、模型权重或数据：

| 组件 | 用途 | 许可证 / 来源 |
| --- | --- | --- |
| Live2D Cubism Core | Live2D 运行时 | Live2D Proprietary Software License（可再分发代码） |
| Live2D 示例模型（Haru、Hiyori、Natori、Mark） | 数字人角色 | 由 `download-avatar-models.ps1` 下载到本机，**不再随仓库提交**；受 Live2D Free Material License / Cubism Sample Data Terms 约束 |
| F5-TTS 代码 | TTS 实现 | MIT — <https://github.com/SWivid/F5-TTS> |
| F5-TTS v1 Base 权重 | 语音合成模型 | **CC-BY-NC-4.0**（非商用）— <https://huggingface.co/SWivid/F5-TTS> |
| Vocos mel-24kHz | 声码器权重 | MIT — <https://huggingface.co/charactr/vocos-mel-24khz> |
| faster-whisper large-v3（Systran CTranslate2 转换） | 语音识别 | MIT — <https://huggingface.co/Systran/faster-whisper-large-v3> |
| 演示种子数据 | 景区文档与游客行为工作簿 | 来自[第十五届“中国软件杯” A5 赛题公开资料包](https://www.cnsoftbei.com/content-3-1245-1.html)；版权归原权利人，本项目不授予额外许可 |
| 其他 Python 与 npm 依赖 | 运行时工具 | 各自包的许可证 |

如需商用，请自行核验上游模型和素材的许可；特别是 F5-TTS v1 Base 权重为非商用条款。
