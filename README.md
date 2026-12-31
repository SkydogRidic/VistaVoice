# VistaVoice — AI Scenic-Area Guide with a Digital Human

English | [简体中文](README.zh-CN.md)

VistaVoice is a locally runnable reference project for a scenic-area knowledge-base assistant with a Live2D digital-human guide. It combines multi-scenic-area retrieval-augmented generation (RAG), streaming multi-turn chat, route planning, voice input, local text-to-speech and optional cloud services in one FastAPI + React application.

> **Platform:** Windows 10/11 x64, with the server, startup scripts, frontend tooling and local TTS worker all running natively on Windows (no WSL required). The UI needs a modern browser with WebGL2. An NVIDIA GPU is strongly recommended for local F5-TTS.

## Origin and data notice

The project's data and task background grew out of the author team's work on **Topic A5, "Scenic-Area Guiding Service AI Digital Human"**, at the 15th "China Software Cup" College Student Software Design Competition (related entry: National Third Prize). **This repository is not the competition submission**; it is an independent open-source project developed further from that topic. It does not represent the official position of, or imply endorsement by, the competition organizers or the topic sponsor.

The scenic-area documents and visitor-behaviour workbook under `backend/seed/` come from the [official public demo scenic-area data package](https://www.cnsoftbei.com/uploadfile/2026/0323/20260323113204906.zip) released for the topic (see the [A5 topic page](https://www.cnsoftbei.com/content-3-1245-1.html)). All rights in that data remain with their respective owners. This project uses the data for learning, research and technical demonstration only and claims no ownership or additional license over it. If a rights holder believes our use is inappropriate, please contact us and we will address it.

## Features

- **Multi-area RAG** — independent knowledge bases per scenic area, document upload, chunking, review, versioning, search and source citations. The demo includes 灵山胜境 and 拈花湾禅意小镇.
- **Streaming AI guide** — `POST /api/public/ask/stream` (SSE) with conversation history and model-directed knowledge-base search via a tool call.
- **Single-turn Q&A API** — `POST /api/public/ask` for simple integrations and evaluation.
- **Digital human** — choose one of four official Live2D sample characters (Haru, Hiyori, Natori, Mark) for each scenic area, with automatic blinking, breathing, physics, motions and audio-driven lip sync.
- **Voice** — a local F5-TTS v1 Base worker in its own native Windows virtual environment for zero-shot voice cloning, plus an optional Doubao voice-cloning provider. Uploading a WAV automatically produces the reference transcript with local faster-whisper (editable before saving), so no handwritten transcript is required. Voice profiles are stored independently and bound to a scenic area.
- **Speech input** — browser recording → local faster-whisper large-v3 transcription → editable text → send.
- **Visitor experience** — welcome page, chat, route recommendations with guided playback, point-of-interest pages and location helpers.
- **Admin console** — model settings, voice library, skills/persona settings, knowledge management, reports, dashboard and audit views.
- **Skills/persona** — the guide's base system prompts are plain editable files under `backend/skills/guide-persona/`.

## Architecture

```text
Browser (React + TypeScript + Vite)
  ├─ visitor site: welcome / chat / route / locate / POI
  └─ admin console: /admin/*
          │  REST + SSE
          ▼
FastAPI backend (backend/app/) ───── PostgreSQL (production, Alembic) / SQLite (local regression, backend/data/xiaojuan.db)
  ├─ retrieval + RAG + chat orchestration
  ├─ LLM provider (any OpenAI-compatible API; DeepSeek by default)
  ├─ F5-TTS worker (native Windows .venv-f5, CUDA or CPU, http://127.0.0.1:8770)
  ├─ faster-whisper ASR (CPU)
└─ optional Doubao TTS integration
```

| Part | Location |
| --- | --- |
| Backend API | `backend/app/` |
| Frontend | `frontend/src/` |
| Seed data | `backend/seed/` |
| Guide prompts | `backend/skills/guide-persona/` |
| Evaluation harness | `backend/eval/` |
| Tests | `backend/tests/`, `frontend/test/` |

## Requirements

| Item | Requirement |
| --- | --- |
| OS | Windows 10/11 x64 |
| Python | 3.12 x64 for the backend; a separate 3.13 x64 environment (`.venv-f5`) for local F5-TTS |
| GPU (optional) | An NVIDIA GPU with a recent driver; only local F5-TTS needs it, and the CPU fallback is very slow |
| Node.js | 20+ (tested with 24.14.1 / npm 11.11.0); Android packaging with Capacitor CLI 9 requires 24+ |
| Browser | Edge or Chrome with WebGL2 |
| Disk | roughly 10–15 GB free for models, two virtual environments and dependencies |
| Network | needed for Python/npm packages, model downloads and an external LLM API |

The local F5-TTS worker runs in a separate Windows virtual environment (`.venv-f5`) and needs a CUDA build of PyTorch for practical synthesis speed. Text-only features and the optional Doubao cloud voices do not need this worker.

## Setup (native Windows)

Run the PowerShell commands below from the repository root. If your PowerShell blocks scripts, use `powershell -ExecutionPolicy Bypass -File ...` or adjust the execution policy for the session.

### 1. Windows Python environment

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

`backend/requirements.txt` covers FastAPI, the OpenAI client, document parsing, `faster-whisper` and PyAV `<16`. The optional `sentence-transformers` dependency is only needed if you switch the embedding provider to `bge`.

### 2. Frontend dependencies

```powershell
cd frontend
npm ci
cd ..
```

Copy `frontend/.env.example` to `frontend/.env.local` only if you need to override defaults, such as the backend URL or the renderer.

### 3. Models

Model weights are not committed. Download them from their upstream projects and place them at the paths below.

#### F5-TTS v1 Base (local speech synthesis)

- Code: <https://github.com/SWivid/F5-TTS> (MIT)
- Weights: <https://huggingface.co/SWivid/F5-TTS> — `F5TTS_v1_Base/model_1250000.safetensors` and `F5TTS_v1_Base/vocab.txt` (weights are **CC-BY-NC-4.0**, see [License](#license-and-third-party-notices))
- ModelScope mirror: <https://www.modelscope.cn/models/SWivid/F5-TTS_Emilia-ZH-EN>
- Vocos vocoder: <https://huggingface.co/charactr/vocos-mel-24khz> (MIT)

Using the Hugging Face CLI (install `huggingface_hub` in the virtualenv):

```powershell
.\.venv\Scripts\hf.exe download SWivid/F5-TTS F5TTS_v1_Base/model_1250000.safetensors F5TTS_v1_Base/vocab.txt --local-dir backend\models\f5-tts
Move-Item backend\models\f5-tts\F5TTS_v1_Base\model_1250000.safetensors backend\models\f5-tts\
Move-Item backend\models\f5-tts\F5TTS_v1_Base\vocab.txt backend\models\f5-tts\
Remove-Item backend\models\f5-tts\F5TTS_v1_Base -Recurse
.\.venv\Scripts\hf.exe download charactr/vocos-mel-24khz --local-dir backend\models\f5-tts\vocos-mel-24khz
```

Expected layout:

```text
backend/models/f5-tts/
├─ model_1250000.safetensors
├─ vocab.txt
└─ vocos-mel-24khz/
   ├─ config.yaml
   └─ pytorch_model.bin
```

If Hugging Face is unreachable, use the ModelScope link above or a trusted Hugging Face mirror; place the two files at the same paths (the `F5TTS_v1_Base/` prefix is removed).

#### faster-whisper large-v3 (speech recognition)

- Model: <https://huggingface.co/Systran/faster-whisper-large-v3> (MIT; CTranslate2 conversion of `openai/whisper-large-v3`)

```powershell
.\.venv\Scripts\hf.exe download Systran/faster-whisper-large-v3 --local-dir backend\models\faster-whisper-large-v3
```

The directory needs `config.json`, `model.bin`, `tokenizer.json`, `vocabulary.json` and `preprocessor_config.json`. Set `XJ_ASR_MODEL_PATH` or `asr.model_path` if you keep it elsewhere.

### 4. Local F5-TTS worker (native Windows)

The worker is a separate Python process in its own virtual environment (do not reuse the backend venv). The backend talks to it over HTTP (default `127.0.0.1:8770`); no WSL is involved.

```powershell
# Run from the repository root; Python 3.13 x64 is recommended for the worker.
py -3.13 -m venv .venv-f5
.\.venv-f5\Scripts\python.exe -m pip install --upgrade pip

# Install the CUDA build of torch / torchaudio first (pick the CUDA index that matches your driver).
# Tested here: Windows 11 / Python 3.13.5 / torch 2.12.0+cu130 / torchaudio 2.11.0+cu130 / RTX 4060 Laptop 8 GB.
.\.venv-f5\Scripts\python.exe -m pip install torch==2.12.0 torchaudio==2.11.0 --index-url https://download.pytorch.org/whl/cu130
# If download.pytorch.org is slow, use a PEP 503 mirror instead:
# .\.venv-f5\Scripts\python.exe -m pip install torch==2.12.0 torchaudio==2.11.0 --index-url https://mirrors.nju.edu.cn/pytorch/whl/cu130/

# Then install the inference-only F5 dependencies (--no-deps keeps the CUDA torch build).
.\.venv-f5\Scripts\python.exe -m pip install -r backend\requirements-f5.txt --no-deps
```

Check the environment with:

```powershell
.\.venv-f5\Scripts\python.exe -c "import torch, f5_tts, vocos; print(torch.__version__, torch.cuda.is_available())"
```

With an NVIDIA GPU this should print `2.12.0+cu130 True`. Without CUDA you can still run the worker with `XJ_LOCAL_TTS_DEVICE=cpu`, but synthesis is very slow.

Useful details:

- The one-click script starts the worker automatically. To manage it manually from `backend/`, run `..\.venv\Scripts\python.exe -m app.services.local_tts_launcher start` (`stop`, `restart` and `status` are also supported).
- The worker listens on `127.0.0.1:8770` only; its log is `backend\data\local-tts\worker.log`.
- `backend\requirements-f5.txt` is a complete locked list (transitive dependencies included; Python 3.13 additionally needs `audioop-lts`) and must be installed with `--no-deps`. The training/extension dependencies declared by `f5-tts` (`accelerate`, `datasets`, `wandb`, `gradio`, `torchcodec`, etc.) are not needed, so the missing-dependency warnings from `pip check` can be ignored.
- `XJ_LOCAL_TTS_PYTHON` or `voice.python` in `config.yaml` overrides the worker Python path; `XJ_LOCAL_TTS_URL` or `voice.local_url` overrides the worker URL used by the backend (no local worker is started when the URL points to another machine).
- To let the backend process start and stop the worker with its own lifespan, set `voice.local_autostart` to `true`. It defaults to `false` because `start-demo.ps1` owns the worker in the demo setup.
- If the worker is not available, the frontend and text chat still start; Live2D will have no voice.

### 5. Configuration

The main configuration is `backend/config.yaml`. The checked-in file contains placeholders only.

- **LLM**: set `llm.api_base` and `llm.model`, then provide the key through the admin page `/admin/models` or the environment variable `XJ_LLM_API_KEY`. Saving through the admin page writes `backend/data/runtime_settings.json`, which is gitignored and overlays `config.yaml`.
- **Default admin account**: `admin / admin` (created on first database initialisation). Change `app.admin_user`, `app.admin_password` and `app.secret` in `config.yaml` before using it beyond a local demo.
- **Optional Doubao voice**: configure it in `/admin/voices`, or use `DOUBAO_TTS_API_KEY` / `DOUBAO_TTS_APP_ID` / `DOUBAO_TTS_ACCESS_TOKEN`. The local F5 route does not require Doubao. When training a new Doubao voice, the admin UI separates the two billing modes: **prepaid** requires a voice-slot ID (`S_...`) purchased from Volcengine; **postpaid** leaves the slot field empty and the backend generates an `xjvoice_...` custom speaker ID. The postpaid route requires the voice-clone 2.0 and postpaid-voice-service entitlements in the Volcengine console.
- **Custom config path**: set `XJ_CONFIG` to point at another YAML file.
- **Voice/ASR paths**: `asr.model_path` or `XJ_ASR_MODEL_PATH` for the whisper model; `voice.local_url` or `XJ_LOCAL_TTS_URL` for the worker.

If no LLM key is configured, the single-turn API falls back to extractive answers built from retrieved snippets; the app still starts.

### 6. Run

```powershell
powershell -ExecutionPolicy Bypass -File .\start-demo.ps1
```

or double-click `start-demo.bat`. The script starts the backend, the native Windows F5 worker and the Vite dev server. If `backend/data/xiaojuan.db` is missing it runs `backend/scripts/seed.py` with the sample data in `backend/seed/`.

On first run:

- The database is created at `backend/data/xiaojuan.db`.
- The seed contains two demo scenic areas, the two scenic DOCX datasets and the demo visitor-behaviour workbook `景点景区旅游数据行为分析数据.xlsx` (50,000 tourist rows and 140,447 visit rows, including fields such as `user_nickname`, `age` and `gender`). Review the dataset's provenance and usage terms before redistribution.
- No credentials or private persona files are included in the repository.

URLs:

| What | URL |
| --- | --- |
| Entry chooser | <http://127.0.0.1:5174/> |
| Visitor site | <http://127.0.0.1:5174/visitor/welcome> |
| Chat | <http://127.0.0.1:5174/visitor/chat> |
| Admin console | <http://127.0.0.1:5174/admin/login> |
| Backend API docs | <http://127.0.0.1:8765/docs> |
| Skills and persona | <http://127.0.0.1:5174/admin/skills> |

Stop the demo with `stop-demo.bat` or:

```powershell
powershell -ExecutionPolicy Bypass -File .\stop-demo.ps1
```

For manual development start `uvicorn app.main:app --host 0.0.0.0 --port 8765` from `backend/`, `npm run dev` from `frontend/`, and, if wanted, `..\.venv\Scripts\python.exe -m app.services.local_tts_launcher start` from `backend/` (or set `voice.local_autostart` to `true`).

### Local test launcher (visitor + admin, no TTS worker by default)

For quick testing of the current visitor site and admin console on this PC:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1
# or double-click start-local-test.bat
```

It starts the API on `8765` and the Vite dev server on `5174`, waits for both to become ready,
prints local/LAN URLs (interface names included), and opens the entry page. It reuses
`backend/data/xiaojuan.db` or whatever PostgreSQL/configuration your existing `backend/.env`
and `VV_*` environment select. The F5-TTS worker is optional: add `-WithTts`. Stop with
`.\start-local-test.bat -Stop` or `powershell -ExecutionPolicy Bypass -File .\start-local-test.ps1 -Stop`.
Logs are in `.runtime-temp\local-test-*.log`.

## Phase 1: PostgreSQL, remote shells, guest accounts and trial quota

Phase 1 (roadmap items 1–6) is documented in [docs/phase1/](./docs/phase1/):

- **[contracts.md](./docs/phase1/contracts.md)** — frozen OpenAPI contract, auth scopes, error format, audio limits and the runtime server-address rule. Machine-readable: [openapi.json](./docs/phase1/openapi.json); generated TypeScript types: `frontend/src/api/schema.d.ts`.
- **[data-model.md](./docs/phase1/data-model.md)** — PostgreSQL entities/constraints, guest accounts, trial quota and legacy material mapping.
- **[postgres.md](./docs/phase1/postgres.md)** — local Docker PostgreSQL, Alembic schema management, SQLite → PostgreSQL migration (dry-run, repeatable import, row/sample checks, backup and rollback).
- **[app-shells.md](./docs/phase1/app-shells.md)** — Capacitor Android visitor shell and Tauri 2 Windows admin shell.
- **[acceptance.md](./docs/phase1/acceptance.md)** — repeatable phase acceptance checklist.

## Phase 2: scenic materials, My Guide, Live2D and text chat

Phase 2 (roadmap items 7–14) is documented in [docs/phase2/](./docs/phase2/):

- **[contracts.md](./docs/phase2/contracts.md)** — scenic backgrounds/themes, avatar/persona/voice catalogs, per-area availability and defaults, visitor “My Guide” config, voice audition, and account-scoped chat history. Machine-readable: [openapi.json](./docs/phase2/openapi.json) (103 paths); `frontend/src/api/schema.d.ts` is generated from it.
- **[data-model.md](./docs/phase2/data-model.md)** — new columns on `scenic_area`, `voice_profile`, `qa_log`, the `guest_guide_config` table, Alembic revision `0002_phase2_guide`, and backup/rollback steps.
- **[acceptance.md](./docs/phase2/acceptance.md)** — regression results and the item 7–14 checklist.
- **[android-test-report.md](./docs/phase2/android-test-report.md)** — HONOR 70 (Android 14) device verification record and screenshots.

The admin app adds **景区与素材** (`/admin/scenic`) for area info, background uploads, theme color, the 4 built-in avatars, personas, and per-area availability/defaults; the voice library adds enable/disable and test/production labels. The visitor app adds **我的导游** (`/visitor/guide`): anonymous choices stay on-device, while signed-in choices are saved per account + area and restored across devices. Scenes use the configured background/theme, chat loads the selected persona prompt on the server, and the **历史** dialog restores, switches or deletes account chat sessions. Startup is unchanged; PostgreSQL runs migration `0002` automatically and existing SQLite databases add the new columns/table on startup.

Quick PostgreSQL start from a fresh checkout:

```powershell
# 1) PostgreSQL 16 (Docker Desktop required; or use your own PostgreSQL instance)
powershell -ExecutionPolicy Bypass -File .\deploy\dev\postgres-compose.ps1

# 2) Configure and migrate (create backend/.env from backend/.env.example)
cd backend
$env:VV_DATABASE_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice"
..\.venv\Scripts\python.exe -m pip install -r requirements.txt
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --dry-run
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8765
```

`GET /health` reports `database: "postgresql"`. `VV_HOST`, `VV_PORT`, `VV_JWT_SECRET`,
`VV_PUBLIC_BASE_URL`, `VV_CORS_ORIGINS`, `VV_UPLOAD_DIR` and `VV_TRIAL_DAILY_LIMIT`
override `config.yaml` without code changes. Without `VV_DATABASE_URL` the server keeps
using SQLite for local regression.

Guest accounts live under `/api/auth/guest/*` (register/login/refresh/logout/me) and are
isolated from admin tokens. Anonymous text Q&A is limited per device + IP + local day
(default 3, configurable at **Admin → System → Trial quota**); logged-in guests are not
limited. Voice input/synthesis requires a guest login. The old web visitor flow remains
available. The React UI gains a **Server settings** screen (health check + persistent
address in `localStorage`), a visitor login/register dialog, remaining-quota display, and
admin guest-account management.

APP shells reuse `frontend/`:

```powershell
cd apps\mobile  ; npm install ; npm run sync:android   # then build android debug APK
cd ..\desktop   ; npm install ; npm run dev           # Tauri admin shell
```

No server or database is embedded in either shell. A phone must be on the same LAN and
enter the server's `http://<LAN-IP>:8765` in **Server settings**. Debug builds allow
cleartext HTTP; release builds should use HTTPS (phase 4).

## Phase 3: routes & manual location, server-side voice, automatic material import

Phase 3 (roadmap items 15–21) is documented in [docs/phase3/](./docs/phase3/):

- **[contracts.md](./docs/phase3/contracts.md)** — route/locate records linked to accounts and devices (`routes/mine`, `locate/history`), ASR audio formats/limits, answer speech `POST /api/public/voice/answer` (selected voice, truncation response header, timeouts/retries/F5 concurrency queue), and admin import task/draft/review/publish APIs. Machine-readable: [openapi.json](./docs/phase3/openapi.json) (118 paths); `frontend/src/api/schema.d.ts` is generated from it.
- **[data-model.md](./docs/phase3/data-model.md)** — new `route_plan` columns (`guest_user_id`/`device_id`), new `locate_log`, `import_task` and `import_draft` tables, Alembic revision `0003_phase3_voice_import`, and backup/rollback steps.
- **[acceptance.md](./docs/phase3/acceptance.md)** — regression results, browser smoke-test record and the item 15–21 checklist.

Visitor app: **Route planning** lists recent routes so narration can be resumed; **Explore** picks the current route from that list for route-based location and shows recent locate records (synced across devices for signed-in guests). Voice questions upload audio to server-side ASR; chat answers and route narration use `/api/public/voice/answer` with the visitor's active My-Guide voice and drive Live2D lip sync. The admin app adds **资料导入** (`/admin/imports`): choose an area and upload `.docx/.xlsx/.csv/.md/.txt` or a text-layer `.pdf`; a background worker calls the server-configured LLM to draft knowledge chunks, attractions and performances; admins edit, split, merge, discard and explicitly publish. Publishing writes to the knowledge base/attractions/performances and embeds chunks in one transaction, rolls back on failure, and is idempotent. Manual knowledge uploads and the behaviour-XLSX entry remain unchanged. New dependency: `pypdf>=4.0`. New config keys `voice.*` (answer length/timeouts/retries/F5 queue) and `imports.*` (file limit/segments/worker) are in `backend/config.yaml`. Startup is unchanged; PostgreSQL runs migration `0003` automatically and old SQLite databases add the new columns/tables on startup.

## Phase 4: offline mode, desktop adaptation, packaging, deployment and v1 acceptance

Phase 4 (roadmap items 22–27) is documented in [docs/phase4/](./docs/phase4/):

- **[offline.md](./docs/phase4/offline.md)** — online-first visitor cache (scenes/catalog/guide options/attraction details/account guide config/background images), offline banner and "requires network" guards for AI chat and voice, automatic refresh on reconnect, cache stats/clear in **My**; no caching of AI/voice, no local models.
- **[desktop.md](./docs/phase4/desktop.md)** — admin layout for 100%–150% DPI and the 880×560 minimum window, unreachable-server banner with session retention.
- **[packaging.md](./docs/phase4/packaging.md)** — branded Android icons/splash, debug (LAN HTTP allowed) and release (HTTPS required, signed) APKs, Windows NSIS installer (per-machine, UAC elevation, embedded WebView2 bootstrapper), build/install steps.
- **[deployment.md](./docs/phase4/deployment.md)** — Windows/LAN launcher `deploy\dev\start-lan.ps1`; production `deploy/prod/docker-compose.yml` (PostgreSQL → migrate → api + separate import worker → nginx same-origin web, optional Caddy HTTPS), environment variables, backup/restore and local-to-cloud migration.
- **[contracts.md](./docs/phase4/contracts.md)** — API 0.5.0 with no path/request/response changes (118 paths), new deployment environment variables and offline cache keys; machine-readable [openapi.json](./docs/phase4/openapi.json).
- **[acceptance.md](./docs/phase4/acceptance.md)** and **[e2e-checklist.md](./docs/phase4/e2e-checklist.md)** — automation/build/deployment records and the v1 end-to-end checklist (including items that still require a real Android device, real domain/HTTPS or real credentials).

Quick commands:

```powershell
# Windows/LAN (sets PUBLIC_BASE_URL and prints LAN addresses; -WithTts adds local F5, -WithPostgres uses Docker PG)
powershell -ExecutionPolicy Bypass -File deploy\dev\start-lan.ps1

# Android (debug allows LAN HTTP; release requires HTTPS and a keystore from init-release-keystore.ps1)
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode debug
powershell -ExecutionPolicy Bypass -File apps\mobile\scripts\build-android.ps1 -Mode release

# Windows admin installer (NSIS, copied to release\)
powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\build-desktop.ps1

# Production Docker on Linux (copy deploy/prod/.env.example to .env first; add --profile https for HTTPS)
cd deploy\prod ; docker compose up -d --build
```

Built artifacts (debug/release APKs and the Windows installer) are copied to the git-ignored `release/` directory.
`.github/workflows/ci.yml` runs backend tests, frontend typecheck/tests/build, Android debug packaging, the Windows installer build and a Docker image build check.

## Digital human avatars

Open `/admin/avatar`, select a scenic area, and choose from four built-in Live2D characters:

- **Haru** — female, professional reception (default name 小娟)
- **Hiyori** — female, friendly/student style (default name 日和)
- **Natori** — male, formal suit/ceremony style (default name 名执)
- **Mark** — male, cartoon style (default name 马克)

Selecting a character prefills its recommended name, opening line and speech speed; edit them if you like and click **Save**. Each scenic area stores its own selection. Voice bindings are managed separately in `/admin/voices`.

Live2D sample model files are **not redistributed in this repository** (the Live2D Free Material License restricts redistribution of the material itself). After cloning, run this once to download the official runtime files and preview images into the gitignored `frontend/public/avatar/live2d/models/` and `frontend/public/avatar/live2d/previews/` folders:

```powershell
powershell -ExecutionPolicy Bypass -File .\download-avatar-models.ps1
```

or double-click `download-avatar-models.bat`. The script downloads from the official Live2D sample-data server; by using it you agree to the [Live2D Free Material License Agreement](https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html) and [Live2D Cubism Sample Data Terms](https://www.live2d.com/eula/live2d-sample-model-terms_en.html). Restart the Vite dev server after downloading if it was already running, then refresh the page.

## Customising the guide persona

The base system prompt is an ordinary skill file, not Python code:

- `backend/skills/guide-persona/SKILL.md` — multi-turn chat prompt (contains a `{area}` placeholder, replaced with the scenic-area name).
- `backend/skills/guide-persona/ask.md` — single-turn `/ask` prompt.

The files are re-read on each request, so edits take effect on the next request. Keep the `kind: persona` line in the frontmatter of `SKILL.md`. Additional local skill folders in `backend/skills/<name>/SKILL.md` can be enabled from `/admin/skills`; enabled skills are appended as style supplements. The private `juan` persona is intentionally not part of the public repository (see `.gitignore`).

## Tests

```powershell
# Backend
cd backend
..\.venv\Scripts\python.exe -m pytest -q

# Frontend
cd ..\frontend
npm run typecheck
npm test
npm run build
```

`npm test` runs the Vitest suite. The optional browser acceptance scripts in `frontend/test/` expect the demo servers to be running and Microsoft Edge; screenshot output goes to the gitignored `frontend/test-output/` folder.

### Evaluation

`backend/eval/` contains the evaluation harness, golden questions and chat scripts:

```powershell
cd backend
..\.venv\Scripts\python.exe scripts\eval_llm.py --show
..\.venv\Scripts\python.exe scripts\eval_chat.py --show
```

These call a configured real LLM and are not part of the offline unit test suite. Generated reports are ignored by `.gitignore`.

## Repository layout

```text
.
├─ README.md / README.zh-CN.md
├─ LICENSE
├─ start-demo.ps1 / stop-demo.ps1 / download-avatar-models.ps1 / *.bat
├─ backend/
│  ├─ app/                 FastAPI app: routers, services, schema
│  ├─ scripts/             seed, F5 worker, evaluation helpers
│  ├─ seed/                demo scenic DOCX files + demo visitor-behaviour XLSX
│  ├─ skills/guide-persona/  editable base persona prompts
│  ├─ eval/                harness and golden data
│  ├─ tests/               pytest suite
│  └─ config.yaml / requirements*.txt
├─ frontend/
│  ├─ src/                 React pages, API client, avatars and admin console
│  ├─ public/avatar/       Live2D Core plus locally downloaded models/previews
│  └─ test/                optional Playwright browser checks
└─ samples/                local voice samples (gitignored)
```

Local-only and generated content (`.venv/`, `.venv-f5/`, `backend/data/`, `backend/models/`, `samples/`, `frontend/node_modules/`, `frontend/dist/`, `backend/skills/juan/`) is excluded by `.gitignore`.

## Security and privacy

This repository follows the usual open-source rule: **commit templates, not secrets or personal data.**

- Never commit `backend/data/runtime_settings.json`, databases, uploaded voice samples, `.env.local` or private personas. They are all listed in `.gitignore`.
- Keys can be supplied through `XJ_LLM_API_KEY` / `DOUBAO_TTS_*` or the admin console. The admin console writes secrets to the ignored runtime-settings file.
- If a credential was ever published or pushed, treat it as compromised: revoke and rotate it, then remove it from Git history if necessary (for example with `git filter-repo`).
- The demo's authentication defaults (`admin / admin`), per-process rate limits and request guards are suitable for local demos, not as hardened internet-facing security.
- Only clone voices from recordings you have permission to use. The bundled seed data comes from the competition's public data package; see "Origin and data notice" for its source and rights.

## License and third-party notices

The project source code is released under the **MIT License**; see [LICENSE](LICENSE). Copyright (c) 2026 VistaVoice contributors.

This license does **not** override the terms of third-party components, model weights or data:

| Component | Use | License / source |
| --- | --- | --- |
| Live2D Cubism Core | Live2D runtime | Live2D Proprietary Software License (redistributable code) |
| Live2D sample models (Haru, Hiyori, Natori, Mark) | Digital human characters | Downloaded locally by `download-avatar-models.ps1`; **not committed to this repository**. Subject to Live2D Free Material License / Cubism Sample Data Terms |
| F5-TTS code | TTS implementation | MIT — <https://github.com/SWivid/F5-TTS> |
| F5-TTS v1 Base weights | Speech synthesis model | **CC-BY-NC-4.0** (non-commercial) — <https://huggingface.co/SWivid/F5-TTS> |
| Vocos mel-24kHz | Vocoder weights | MIT — <https://huggingface.co/charactr/vocos-mel-24khz> |
| faster-whisper large-v3 (Systran CTranslate2 conversion) | Speech recognition | MIT — <https://huggingface.co/Systran/faster-whisper-large-v3> |
| Demo seed data | scenic documents and visitor-behaviour workbook | from the [15th "China Software Cup" topic A5 public data package](https://www.cnsoftbei.com/content-3-1245-1.html); rights remain with their owners; no additional license is granted here |
| Other Python and npm dependencies | Runtime tooling | per-package licenses |

If you need commercial use, review the upstream model and asset licenses yourself; in particular, the F5-TTS v1 Base weights are non-commercial.
