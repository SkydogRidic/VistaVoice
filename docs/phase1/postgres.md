# PostgreSQL 落地与 SQLite 数据迁移

## 1. 本机启动 PostgreSQL（Docker）

```powershell
# 需要 Docker Desktop 已启动
powershell -ExecutionPolicy Bypass -File .\deploy\dev\postgres-compose.ps1
# 或： docker compose -f deploy\dev\postgres-compose.yml up -d
```

默认连接串（可用 `deploy/dev/.env` 覆盖端口/口令）：

```text
postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice
```

没有 Docker 时，也可安装 PostgreSQL 16 后手动执行：

```sql
CREATE USER vistavoice WITH PASSWORD 'vistavoice';
CREATE DATABASE vistavoice OWNER vistavoice;
```

## 2. 服务端配置

把 `backend/.env.example` 复制为 `backend/.env`，至少设置：

```dotenv
VV_DATABASE_URL=postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice
VV_JWT_SECRET=请替换为足够长的随机字符串
VV_HOST=0.0.0.0
VV_PORT=8765
VV_PUBLIC_BASE_URL=
VV_RUNTIME_DIR=data
```

环境变量优先级：真实环境变量 > `backend/.env` > `config.yaml` > 运行时设置文件
（`data/runtime_settings.json`，LLM 密钥等管理后台保存项）。`XJ_` 旧前缀仍兼容。

所有配置项说明：

| 配置 | 环境变量 | 默认 | 说明 |
| --- | --- | --- | --- |
| `app.database_url` | `VV_DATABASE_URL` | 空（回退 SQLite `db_path`） | PostgreSQL 或 SQLite URL |
| `app.host/port` | `VV_HOST/VV_PORT` | `0.0.0.0/8765` | 局域网监听地址 |
| `app.secret` | `VV_JWT_SECRET` | 开发占位值 | JWT 签名密钥，生产必须替换 |
| `app.public_base_url` | `VV_PUBLIC_BASE_URL` | 空 | 对外媒体/资源绝对地址前缀；空时返回相对路径 |
| `app.cors_origins` | `VV_CORS_ORIGINS` | `*` | 逗号分隔来源；生产改具体域名 |
| `app.upload_dir` | `VV_UPLOAD_DIR` | `data/uploads` | 上传目录（相对 backend/） |
| `app.runtime_dir` | `VV_RUNTIME_DIR` | `data` | 管理后台运行时设置文件目录 |
| `trial.daily_limit` | `VV_TRIAL_DAILY_LIMIT` | `3` | 匿名每日文字试聊默认额度；后台覆盖优先 |
| `asr.*` / `voice.*` | `XJ_ASR_MODEL_PATH`、`XJ_LOCAL_TTS_URL`、`DOUBAO_TTS_*` | 见配置 | 语音供应商配置（密钥只在服务端） |

## 3. Alembic 管理 schema

```powershell
cd backend
..\.venv\Scripts\python.exe -m alembic upgrade head      # 应用迁移
..\.venv\Scripts\python.exe -m alembic current           # 当前版本
..\.venv\Scripts\python.exe -m alembic downgrade base    # 仅开发环境回滚（会删表！）
..\.venv\Scripts\python.exe -m alembic upgrade head --sql > upgrade.sql  # 生成 SQL
```

应用启动时（`init_db()`）也会对 PostgreSQL 自动执行 `upgrade head`。初始迁移
`0001_initial_schema` 执行 [schema_pg.sql](../../backend/alembic/schema_pg.sql)，
包含旧 30 张表、第一阶段新表与第二阶段素材目录表。

SQLite 回归/旧版本仍由 `app/schema.sql` + `db.migrate()` 管理，不依赖 Alembic；
测试默认使用临时 SQLite，不影响 `backend/data/xiaojuan.db`。

## 4. SQLite → PostgreSQL 迁移

### 4.1 迁移前备份

1. 停掉正在写 SQLite 的后端写入（建议停止演示服务）。
2. 脚本默认会先用 SQLite backup API 自动备份到
   `backend/data/backups/xiaojuan-<时间戳>.db`；也可手工复制该文件。
3. 目标 PostgreSQL 用 `pg_dump` 备份（如果有旧数据）：

```powershell
pg_dump -Fc -h 127.0.0.1 -U vistavoice -d vistavoice -f vistavoice-before-migration.dump
```

### 4.2 dry-run（只读核对）

```powershell
cd backend
$env:VV_DATABASE_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice"
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --dry-run --report migration-plan.json
```

输出每个源表的行数、目标库现有行数/缺失表；dry-run 不执行 Alembic、不备份、不写目标库。

### 4.3 正式迁移

```powershell
..\.venv\Scripts\python.exe scripts\migrate_sqlite_to_pg.py --report migration-report.json --fail-on-mismatch
```

执行内容：

1. 自动备份源 SQLite（`--no-backup` 可跳过）；
2. `alembic upgrade head` 建目标 schema；
3. 按外键拓扑顺序批量导入全部表（`ON CONFLICT (主键) DO NOTHING`）；
4. 逐表重置 serial 序列，避免新写入撞旧 ID；
5. 逐表行数核对 + 每表前 3/后 2 行字段抽样比对 + 源库 `PRAGMA foreign_key_check`；
6. 执行素材目录种子与旧 `avatar_config/voice_profile/skill_setting` 映射；
7. `--report` 可保存 JSON 报告；`--fail-on-mismatch` 在抽样不一致时返回退出码 2。

### 4.4 迁移后验收

```powershell
cd backend
..\.venv\Scripts\python.exe -c "from app.db import init_db; print(init_db())"
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8765
```

- `GET /health` 返回 `database: "postgresql"`；
- 用旧管理员账号（如 `admin/admin`）登录 `/api/admin/login`；
- 访问知识库列表、检索、路线推荐等既有接口；
- 上传目录（`backend/data/uploads`）保留在原位置，迁移脚本不改写文件；
- 若抽样报告有 `mismatches`，先按报告里的表/主键/列定位，不要带着不一致切流量。

## 5. 回滚说明

1. **应用回滚**：把 `VV_DATABASE_URL` 置空并恢复 `db_path` 指向迁移前备份的 SQLite
   （或直接切回旧版本服务），旧数据在迁移期间未被修改。
2. **目标 PostgreSQL 回滚**：
   - 迁移前用 `pg_dump` 备份：`pg_restore --clean --if-exists -h ... -U vistavoice -d vistavoice vistavoice-before-migration.dump`；
   - 若无旧数据：`alembic downgrade base` 或重建数据库后重新 `alembic upgrade head`；
3. 迁移脚本可重复执行：已存在的同主键行跳过，不会重复写入；修复冲突后重跑即可。

## 6. 测试

```powershell
# SQLite 回归（含新增账号/试聊/兼容层测试）
cd backend
..\.venv\Scripts\python.exe -m pytest -q

# 可选 PostgreSQL 集成测试（需要真实实例）
$env:VV_TEST_PG_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice_test"
..\.venv\Scripts\python.exe -m pytest -q tests\test_postgres_integration.py
```
