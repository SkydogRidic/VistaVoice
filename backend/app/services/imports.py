# -*- coding: utf-8 -*-
"""资料自动导入（第三阶段第 19–21 项）。

流程：管理员选景区 + 上传资料 → 校验并解析（.docx/.xlsx/.csv/.md/.txt/带文本层 .pdf）
→ 后台 worker 调用服务器端 LLM 生成草稿（知识块 / 景点 / 演出场次）
→ 管理员在审核页查看、编辑、拆分、合并、丢弃 → 确认发布。

硬规则：
  * 解析失败 / 格式不支持 / 扫描件 / 加密 PDF / 旧 .doc/.xls / 游客行为 Excel
    在上传时就拒绝，不留下任务或草稿；
  * 只生成草稿，没有任何自动发布路径；LLM 未配置或输出不合格时任务失败并给出原因；
  * 发布在单个事务里写入 knowledge_doc / knowledge_chunk / attraction / performance，
    add_chunks 同步触发向量化；中途失败整体回滚；重复发布/重复上传按内容指纹跳过；
  * 原有手工知识库上传、行为 Excel 明细表入口保持不变。
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
import re
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

from app.config import get_config
from app.db import rows, session
from app.services import llm
from app.services.docs import add_chunks, create_doc, refresh_doc_status
from app.services.importers import parse_performances

logger = logging.getLogger(__name__)

ALLOWED_EXT = (".docx", ".xlsx", ".csv", ".md", ".markdown", ".txt", ".text", ".pdf")
REJECT_EXT = {
    ".doc": "旧版 .doc 暂不支持，请用 Word 另存为 .docx 后重新上传",
    ".xls": "旧版 .xls 暂不支持，请用 Excel 另存为 .xlsx 后重新上传",
}
DEFAULT_MAX_BYTES = 20 * 1024 * 1024
TASK_STATUSES = ("queued", "parsing", "extracting", "draft_ready", "published", "discarded", "failed")
DRAFT_KINDS = ("knowledge", "attraction", "performance")
ATTACHMENT_FIELDS = ("location", "params", "core_function", "culture",
                     "detail", "highlights", "performance_info", "remark")
FIELD_LIMITS = {"name": 80, "detail": 1500, **{name: 500 for name in ATTACHMENT_FIELDS if name != "detail"}}
KNOWLEDGE_MAX_CHARS = 1200
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_BEHAVIOR_COLUMNS = {"tourist_id", "attraction_name", "visit_date"}
_STRUCTURED_HEADERS = ("景点ID", "景点名称", "景区名称")


class ImportFailure(Exception):
    """可读的业务错误；status 用于 HTTP 映射。"""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.message = message
        self.status = status


@dataclass
class _Chunk:
    title: str
    content: str
    parent_text: str = ""
    attraction_id: str | None = None
    strategy: str = "import"
    version: str = ""


def _cfg_int(name: str, default: int) -> int:
    section = getattr(get_config(), "imports", None)
    value = getattr(section, name, default)
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _cfg_bool(name: str, default: bool) -> bool:
    section = getattr(get_config(), "imports", None)
    value = getattr(section, name, default)
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on")
    return bool(value)


def _cfg_float(name: str, default: float) -> float:
    section = getattr(get_config(), "imports", None)
    value = getattr(section, name, default)
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


def _clean(value) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _clean_block(value) -> str:
    text = str(value or "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def max_upload_bytes() -> int:
    return max(1024, _cfg_int("max_bytes", DEFAULT_MAX_BYTES))


def safe_filename(name: str) -> str:
    base = Path(str(name or "upload")).name.replace("\\", "/").split("/")[-1]
    base = re.sub(r"[^\w.\-\u4e00-\u9fff()（）]+", "_", base).strip("._")
    return (base or "upload")[:150]


def _decode_text(data: bytes) -> str:
    if b"\x00" in data[:4096]:
        raise ValueError("文件内容不是文本（含二进制数据）")
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16")
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


# ---------------- 解析与类型识别 ----------------

def _parse_docx(data: bytes) -> dict:
    from app.services.chunking.ir import parse as parse_ir
    if not data.startswith(b"PK"):
        raise ValueError("不是合法的 .docx 文件（内容不是 Office 文档）")
    try:
        ir = parse_ir("upload.docx", data)
    except ValueError as exc:
        raise ValueError(f"docx 无法解析：{exc}") from None
    tables = [block.table for block in ir.blocks if block.type == "table" and block.table]
    text = ir.full_text or ""
    structured = any(
        headers and any(header in headers for header in _STRUCTURED_HEADERS)
        for headers in (table[0] for table in tables if len(table) >= 1))
    return {"format": "docx", "text": text, "tables": tables,
            "blocks": len(ir.blocks), "doc_kind": "structured" if structured else "long_doc"}


def _parse_text_file(data: bytes, fmt: str) -> dict:
    text = _decode_text(data)
    if not text.strip():
        raise ValueError("文件为空或没有可读取的文字")
    return {"format": fmt, "text": text, "tables": [], "blocks": len(text.splitlines()),
            "doc_kind": "long_doc"}


def _parse_csv(data: bytes) -> dict:
    text = _decode_text(data)
    try:
        sample = text[:4096]
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ","
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    table_rows = [[_clean(cell) for cell in row] for row in reader if any(_clean(c) for c in row)]
    return _parse_tables([table_rows], "csv")


def _parse_xlsx(data: bytes) -> dict:
    if not data.startswith(b"PK"):
        raise ValueError("不是合法的 .xlsx 文件（内容不是 Office 文档）")
    import openpyxl
    try:
        workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"xlsx 无法解析：{exc}") from None
    tables: list[list[list[str]]] = []
    try:
        for sheet in workbook.worksheets[:8]:
            table: list[list[str]] = []
            for index, row in enumerate(sheet.iter_rows(values_only=True)):
                if index >= 3000:
                    break
                cells = [_clean(value) for value in row[:60]]
                if any(cells):
                    table.append(cells)
            if table:
                tables.append(table)
    finally:
        workbook.close()
    if not tables:
        raise ValueError("xlsx 里没有可读取的内容")
    # 游客行为明细 Excel 走原有专用入口，不进入自动导入
    for table in tables:
        headers = {str(cell).strip().lower() for cell in table[0]}
        if _BEHAVIOR_COLUMNS.issubset(headers):
            raise ImportFailure(
                "这是游客行为明细 Excel，请使用「知识库 → 上传明细表（直接入库）」专用入口导入，"
                "不进入资料自动导入流程", 422)
    return _parse_tables(tables, "xlsx")


def _parse_tables(tables: list[list[list[str]]], fmt: str) -> dict:
    lines: list[str] = []
    blocks = 0
    for table in tables:
        if not table:
            continue
        if len(table) >= 1 and any(cell for cell in table[0]):
            lines.append("；".join(cell for cell in table[0] if cell))
            blocks += 1
        for row in table[1:]:
            lines.append("；".join(cell for cell in row if cell))
            blocks += 1
    text = "\n".join(line for line in lines if line.strip())
    if not text.strip():
        raise ValueError("文件里没有可读取的表格内容")
    structured = False
    for table in tables:
        if not table:
            continue
        headers = table[0]
        if any(header in headers for header in _STRUCTURED_HEADERS):
            structured = True
            break
    return {"format": fmt, "text": text, "tables": tables, "blocks": blocks,
            "doc_kind": "structured" if structured else "long_doc"}


def _parse_pdf(data: bytes) -> dict:
    if not data.startswith(b"%PDF-"):
        raise ValueError("不是合法的 PDF 文件")
    try:
        from pypdf import PdfReader
    except ImportError:
        raise ImportFailure("服务器未安装 PDF 解析依赖 pypdf，请执行 pip install -r requirements.txt", 503) from None
    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"PDF 无法解析：{exc}") from None
    if reader.is_encrypted:
        try:
            decrypted = reader.decrypt("")
        except Exception:  # noqa: BLE001
            decrypted = 0
        if not decrypted:
            raise ValueError("PDF 已加密，无法解析；请提供未加密的带文本层 PDF")
    parts: list[str] = []
    page_count = min(len(reader.pages), 300)
    for index in range(page_count):
        try:
            parts.append(reader.pages[index].extract_text() or "")
        except Exception as exc:  # noqa: BLE001 单页失败不拖垮整份文件
            logger.warning("PDF 第 %d 页解析失败：%s", index + 1, exc)
    text = "\n\n".join(part.strip() for part in parts if part.strip())
    if len(re.sub(r"\s+", "", text)) < 10:
        raise ValueError("未检测到文本层（可能是扫描版 PDF）；首版不支持扫描件 OCR，请提供可复制文字的 PDF")
    return {"format": "pdf", "text": text, "tables": [], "blocks": len(parts),
            "doc_kind": "long_doc", "pages": page_count}


def detect_and_parse(filename: str, data: bytes) -> dict:
    """校验文件类型并按扩展名解析；任何不合法输入都抛 ImportFailure/ValueError，不落库。"""
    suffix = Path(filename or "").suffix.lower()
    if not data:
        raise ValueError("文件为空")
    if len(data) > max_upload_bytes():
        raise ImportFailure(f"文件超过 {max_upload_bytes() // (1024 * 1024)}MB 上限", 413)
    if suffix in REJECT_EXT:
        raise ImportFailure(REJECT_EXT[suffix], 422)
    if suffix not in ALLOWED_EXT:
        raise ImportFailure(
            "不支持的文件类型 " + (suffix or "（无扩展名）")
            + "；支持 .docx / .xlsx / .csv / .md / .txt / 带文本层 .pdf", 422)
    try:
        if suffix == ".docx":
            parsed = _parse_docx(data)
        elif suffix == ".xlsx":
            parsed = _parse_xlsx(data)
        elif suffix == ".csv":
            parsed = _parse_csv(data)
        elif suffix == ".pdf":
            parsed = _parse_pdf(data)
        else:
            parsed = _parse_text_file(data, "md" if suffix in (".md", ".markdown") else "txt")
    except ImportFailure:
        raise
    except ValueError as exc:
        raise ValueError(str(exc)) from None
    except Exception as exc:  # noqa: BLE001 兜底为可读错误
        logger.exception("解析资料失败 %s", filename)
        raise ValueError(f"资料解析失败：{str(exc)[:200]}") from None
    text = parsed.get("text") or ""
    if not text.strip():
        raise ValueError("资料里没有可读取的文字")
    max_chars = max(1000, _cfg_int("max_chars", 200000))
    truncated = len(text) > max_chars
    parsed["text"] = text[:max_chars]
    parsed["chars"] = len(parsed["text"])
    parsed["truncated"] = truncated
    parsed["doc_kind_label"] = "结构化资料" if parsed.get("doc_kind") == "structured" else "长文档资料"
    return parsed


# ---------------- 任务 ----------------

def _task_row(conn, task_id: int) -> dict:
    found = conn.execute("SELECT * FROM import_task WHERE id=?", (int(task_id),)).fetchone()
    if not found:
        raise ImportFailure("导入任务不存在", 404)
    return dict(found)


def _loads(value, default):
    try:
        data = json.loads(value or "")
    except (ValueError, TypeError):
        return default
    return data if isinstance(data, type(default)) else default


def _draft_rows(conn, task_id: int, kind: str | None = None, status: str | None = None) -> list[dict]:
    clauses, params = ["task_id=?"], [int(task_id)]
    if kind:
        clauses.append("kind=?")
        params.append(kind)
    if status:
        clauses.append("status=?")
        params.append(status)
    found = rows(conn, f"""SELECT * FROM import_draft WHERE {' AND '.join(clauses)}
                           ORDER BY CASE kind WHEN 'knowledge' THEN 0 WHEN 'attraction' THEN 1
                                              WHEN 'performance' THEN 2 ELSE 3 END, seq, id""", params)
    for item in found:
        item["fields"] = _loads(item.pop("fields_json", "{}"), {})
        item["issues"] = _loads(item.pop("issues_json", "[]"), [])
    return found


def draft_payload(row: dict) -> dict:
    item = dict(row)
    item["fields"] = _loads(item.pop("fields_json", "{}"), {})
    item["issues"] = _loads(item.pop("issues_json", "[]"), [])
    return item


def task_payload(conn, task: dict, *, with_drafts: bool = False) -> dict:
    data = dict(task)
    data["meta"] = _loads(data.pop("meta_json", "{}"), {})
    counts = {"pending": 0, "published": 0, "discarded": 0}
    kinds: dict[str, int] = {}
    for row in conn.execute(
            "SELECT status, kind, COUNT(*) AS n FROM import_draft WHERE task_id=? GROUP BY status, kind",
            (task["id"],)).fetchall():
        counts[row["status"]] = counts.get(row["status"], 0) + row["n"]
        kinds[row["kind"]] = kinds.get(row["kind"], 0) + row["n"]
    data["counts"] = counts
    data["kind_counts"] = kinds
    data["draft_count"] = sum(counts.values())
    data["is_running"] = data.get("status") in ("queued", "parsing", "extracting")
    if with_drafts:
        data["drafts"] = _draft_rows(conn, task["id"])
    return data


def list_tasks(conn, *, area_id: str | None = None, status: str | None = None,
               limit: int = 50) -> list[dict]:
    clauses, params = [], []
    if area_id:
        clauses.append("t.area_id=?")
        params.append(area_id)
    if status:
        clauses.append("t.status=?")
        params.append(status)
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    params.append(max(1, min(200, int(limit or 50))))
    found = rows(conn, f"""
        SELECT t.*, a.name AS area_name FROM import_task t
        JOIN scenic_area a ON a.id = t.area_id {where}
        ORDER BY t.id DESC LIMIT ?""", params)
    return [task_payload(conn, item) for item in found]


def import_meta() -> dict:
    return {
        "formats": list(ALLOWED_EXT),
        "max_bytes": max_upload_bytes(),
        "llm_configured": llm.is_configured(),
        "llm_model": llm.llm_info().get("model") or "",
        "llm_message": llm.llm_info().get("message") or "",
        "reject": REJECT_EXT,
    }


def create_task(conn, *, area_id: str, filename: str, data: bytes,
                created_by: str = "", parsed: dict | None = None) -> tuple[dict, bool]:
    """解析成功后创建任务；同一景区同一内容哈希的进行中/已完成任务直接复用。"""
    if not conn.execute("SELECT 1 FROM scenic_area WHERE id=?", (area_id,)).fetchone():
        raise ImportFailure("景区不存在", 404)
    filename = safe_filename(filename)
    suffix = Path(filename).suffix.lower()
    parsed = parsed or detect_and_parse(filename, data)
    digest = hashlib.sha256(data).hexdigest()
    existing = conn.execute(
        """SELECT * FROM import_task
           WHERE area_id=? AND file_sha256=? AND status NOT IN ('failed','discarded')
           ORDER BY id DESC LIMIT 1""", (area_id, digest)).fetchone()
    if existing:
        return task_payload(conn, dict(existing)), False

    now = _now()
    meta = {
        "format": parsed.get("format"), "doc_kind_label": parsed.get("doc_kind_label"),
        "parsed_chars": parsed.get("chars"), "parsed_blocks": parsed.get("blocks"),
        "truncated": bool(parsed.get("truncated")),
    }
    cur = conn.execute(
        """INSERT INTO import_task
           (area_id, filename, file_ext, file_size, file_sha256, source_path, doc_kind,
            status, progress, parsed_chars, parsed_blocks, meta_json, created_by,
            created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '', ?, 'queued', 0, ?, ?, ?, ?, ?, ?)""",
        (area_id, filename, suffix, len(data), digest, parsed.get("doc_kind") or "long_doc",
         int(parsed.get("chars") or 0), int(parsed.get("blocks") or 0),
         json.dumps(meta, ensure_ascii=False), created_by[:60], now, now))
    task_id = int(cur.lastrowid)
    upload_dir = Path(get_config().app.upload_dir)
    folder = upload_dir / "imports" / str(task_id)
    stored = folder / filename
    relative = f"imports/{task_id}/{filename}"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        stored.write_bytes(data)
        conn.execute("UPDATE import_task SET source_path=? WHERE id=?", (relative, task_id))
    except Exception:
        conn.execute("DELETE FROM import_task WHERE id=?", (task_id,))
        shutil_rmtree(folder)
        raise
    task = dict(conn.execute("SELECT * FROM import_task WHERE id=?", (task_id,)).fetchone())
    return task_payload(conn, task), True


def shutil_rmtree(path: Path) -> None:
    import shutil
    shutil.rmtree(path, ignore_errors=True)


def _source_path(task: dict) -> Path:
    upload_dir = Path(get_config().app.upload_dir).resolve()
    path = (upload_dir / str(task.get("source_path") or "")).resolve()
    if upload_dir not in path.parents or not path.is_file():
        raise ImportFailure("找不到上传时保存的源文件，无法处理；请重新上传", 422)
    return path


def _update_task(task_id: int, **fields) -> None:
    fields["updated_at"] = _now()
    sets = ", ".join(f"{key}=?" for key in fields)
    with session() as conn:
        conn.execute(f"UPDATE import_task SET {sets} WHERE id=?", (*fields.values(), int(task_id)))


# ---------------- LLM 草稿生成 ----------------

EXTRACT_SYSTEM_PROMPT = (
    "你是景区资料整理员。只依据给定的资料片段整理内容，不得编造资料之外的事实；"
    "资料里没有的信息一律留空字符串或空数组。\n"
    "请只输出一个 JSON 对象，不要输出任何解释、不要用 Markdown 代码块。结构固定为：\n"
    '{"doc_title":"资料标题（取文内标题或简明概括）",'
    '"doc_type":"long_doc 或 structured",'
    '"knowledge_chunks":[{"title":"块标题","content":"块正文（尽量保持原文表述，不超过 600 字）",'
    '"attraction_name":"关联景点名，可空字符串"}],'
    '"attractions":[{"name":"景点名","location":"具体位置","params":"建筑/景观参数",'
    '"core_function":"核心功能","culture":"文化内涵","detail":"详细介绍",'
    '"highlights":"游玩亮点","performance_info":"含时间的演艺/开放信息原句","remark":"备注"}],'
    '"performances":[{"attraction_name":"景点名","show_time":"HH:MM",'
    '"duration_min":15,"note":"场次说明"}]}\n'
    "规则：knowledge_chunks 把资料切成便于检索的知识块（1~8 块，可关联景点名）；"
    "attractions 仅在资料描述了具体景点/建筑/体验项目时输出；"
    "performances 只在资料给出明确演出/讲解场次和时间时输出；"
    "识别不出对应内容时输出空数组。"
)
_EXTRACT_SETTINGS_OVERRIDES = {"max_tokens": 6000, "temperature": 0.1, "timeout": 120}


def _json_object(text: str) -> dict:
    if not text:
        raise ValueError("大模型返回空内容")
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z]*\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("大模型输出不是 JSON 对象")
    try:
        data = json.loads(cleaned[start:end + 1])
    except json.JSONDecodeError as exc:
        raise ValueError(f"大模型输出的 JSON 无法解析：{exc}") from None
    if not isinstance(data, dict):
        raise ValueError("大模型输出不是 JSON 对象")
    return data


def split_segments(text: str, segment_chars: int = 5000, max_segments: int = 12) -> tuple[list[str], bool]:
    """把资料切成大小合适的段（按段落/句子），返回 (段列表, 是否因上限截断)。"""
    segment_chars = max(500, int(segment_chars))
    max_segments = max(1, int(max_segments))
    pieces: list[str] = []
    for paragraph in re.split(r"\n\s*\n|\n", text or ""):
        paragraph = paragraph.strip()
        if not paragraph:
            continue
        while len(paragraph) > segment_chars:
            cut = max((paragraph.rfind(mark, 0, segment_chars) for mark in "。！？；.!?;"), default=-1)
            cut = cut + 1 if cut >= segment_chars // 2 else segment_chars
            pieces.append(paragraph[:cut].strip())
            paragraph = paragraph[cut:].strip()
        if paragraph:
            pieces.append(paragraph)
    segments: list[str] = []
    current = ""
    for piece in pieces:
        if current and len(current) + len(piece) + 1 > segment_chars:
            segments.append(current)
            current = piece
        else:
            current = f"{current}\n{piece}" if current else piece
    if current:
        segments.append(current)
    truncated = len(segments) > max_segments
    return segments[:max_segments], truncated


def _extract_segment(area_name: str, segment: str, index: int, total: int) -> dict:
    settings = {**llm._settings(), **_EXTRACT_SETTINGS_OVERRIDES}
    user = (
        f"景区名称：{area_name}\n资料片段 {index + 1}/{total}：\n{segment}\n\n"
        "请按约定 JSON 结构整理这一段的草稿。"
    )
    answer = llm._chat(settings, [
        {"role": "system", "content": EXTRACT_SYSTEM_PROMPT},
        {"role": "user", "content": user},
    ])
    return _json_object(answer)


def _fingerprint(kind: str, *values) -> str:
    raw = "\n".join([kind, *[str(value or "") for value in values]])
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:24]


def _normalize_knowledge(item) -> dict | None:
    if not isinstance(item, dict):
        return None
    content = _clean_block(item.get("content"))[:KNOWLEDGE_MAX_CHARS]
    title = _clean(item.get("title"))[:120]
    if not content and not title:
        return None
    title = title or content[:24] or "（未命名知识块）"
    attraction_name = _clean(item.get("attraction_name"))[:80]
    return {"kind": "knowledge", "title": title, "content": content,
            "fields": {"attraction_name": attraction_name}}


def _normalize_attraction(item) -> dict | None:
    if not isinstance(item, dict):
        return None
    fields = {name: _clean(item.get(name))[:FIELD_LIMITS[name]]
              for name in ("name", *ATTACHMENT_FIELDS)}
    if not any(fields.values()):
        return None
    title = fields["name"] or "（未命名景点）"
    content = fields["detail"] or fields["highlights"] or fields["culture"] or fields["core_function"]
    return {"kind": "attraction", "title": title[:120], "content": content[:1500],
            "fields": fields}


def _normalize_performance(item) -> dict | None:
    if not isinstance(item, dict):
        return None
    attraction_name = _clean(item.get("attraction_name") or item.get("attraction"))[:80]
    show_time = _clean(item.get("show_time"))[:10]
    note = _clean(item.get("note") or item.get("name"))[:300]
    duration = item.get("duration_min")
    try:
        duration = int(duration) if duration not in (None, "") else None
    except (TypeError, ValueError):
        duration = duration  # 保留原值，校验时标错
    if not attraction_name and not show_time and not note:
        return None
    title = f"{attraction_name or '未知景点'} · {show_time or '时间未填'}"
    return {"kind": "performance", "title": title[:120], "content": note,
            "fields": {"attraction_name": attraction_name, "show_time": show_time,
                       "duration_min": duration, "note": note}}


def _normalize_extraction(raws: list[dict]) -> tuple[str, str, list[dict]]:
    """把多段模型输出合并为草稿列表：去重、生成演出草稿、解析景点场次。"""
    doc_title = ""
    doc_type = ""
    drafts: list[dict] = []
    seen: set[str] = set()

    def add(draft: dict | None, fingerprint: str | None = None) -> None:
        if not draft:
            return
        fp = fingerprint or _fingerprint(draft["kind"], draft.get("content") or "",
                                         json.dumps(draft.get("fields") or {}, ensure_ascii=False, sort_keys=True))
        if fp in seen:
            return
        seen.add(fp)
        draft["fingerprint"] = fp
        drafts.append(draft)

    for raw in raws:
        if not doc_title:
            doc_title = _clean(raw.get("doc_title"))[:120]
        if not doc_type:
            value = _clean(raw.get("doc_type")).lower()
            if value in ("long_doc", "structured"):
                doc_type = value
        for item in (raw.get("knowledge_chunks") or []):
            add(_normalize_knowledge(item))
        for item in (raw.get("attractions") or []):
            draft = _normalize_attraction(item)
            if draft:
                fp = _fingerprint("attraction", _clean(draft["fields"].get("name")))
                add(draft, fp)
        for item in (raw.get("performances") or []):
            draft = _normalize_performance(item)
            if draft:
                fp = _fingerprint("performance", draft["fields"].get("attraction_name"),
                                  draft["fields"].get("show_time"), draft["fields"].get("note"))
                if fp not in seen:
                    seen.add(fp)
                    draft["fingerprint"] = fp
                    drafts.append(draft)

    # 景点字段里的“演艺/开放信息”也拆成演出草稿（与 LLM 显式给出的场次去重）
    existing_notes = {(d["fields"].get("attraction_name") or "", d["fields"].get("show_time") or "")
                      for d in drafts if d["kind"] == "performance"}
    for draft in list(drafts):
        if draft["kind"] != "attraction":
            continue
        name = draft["fields"].get("name") or ""
        info = draft["fields"].get("performance_info") or ""
        if not info:
            continue
        for perf in parse_performances(info):
            key = (name, perf.get("show_time") or "")
            if key in existing_notes:
                continue
            existing_notes.add(key)
            note_draft = _normalize_performance({
                "attraction_name": name, "show_time": perf.get("show_time"),
                "duration_min": perf.get("duration_min"), "note": perf.get("note"),
            })
            if note_draft:
                fp = _fingerprint("performance", note_draft["fields"].get("attraction_name"),
                                  note_draft["fields"].get("show_time"),
                                  note_draft["fields"].get("note"))
                if fp not in seen:
                    seen.add(fp)
                    note_draft["fingerprint"] = fp
                    drafts.append(note_draft)
    return doc_title, doc_type, drafts


def _extract(area_name: str, text: str) -> tuple[list[dict], dict]:
    """调用 LLM 分段抽取；返回 (raw 列表, meta)。全部段失败时抛 ValueError。"""
    if not llm.is_configured():
        raise ImportFailure(
            "未配置大模型（llm.api_base / model / 密钥），无法生成草稿；请先在「模型设置」中配置后重试", 422)
    segments, truncated = split_segments(
        text, _cfg_int("segment_chars", 5000), _cfg_int("max_segments", 12))
    if not segments:
        raise ImportFailure("解析后没有可用文本内容，无法生成草稿", 422)
    raws: list[dict] = []
    errors: list[str] = []
    for index, segment in enumerate(segments):
        try:
            raws.append(_extract_segment(area_name, segment, index, len(segments)))
        except Exception as exc:  # noqa: BLE001 单段失败保留其余段
            logger.warning("资料导入第 %d/%d 段抽取失败：%s", index + 1, len(segments), exc)
            errors.append(f"第 {index + 1} 段：{str(exc)[:160]}")
    if not raws:
        raise ImportFailure("大模型调用失败或输出不合格：" + "；".join(errors[:3]), 502)
    meta = {"model": llm._settings().get("model") or "", "segments": len(segments),
            "segments_ok": len(raws), "segments_truncated": truncated,
            "segment_errors": errors}
    return raws, meta


def _task_meta(task: dict) -> dict:
    return _loads(task.get("meta_json", "{}"), {})


def _attr_map(conn, area_id: str) -> dict[str, dict]:
    return {row["name"].strip(): row for row in rows(
        conn, "SELECT id, name FROM attraction WHERE area_id=?", (area_id,))}


def _pending_attraction_names(conn, task_id: int, drafts: list[dict]) -> set[str]:
    names = {str((d.get("fields") or {}).get("name") or "").strip()
             for d in drafts if d.get("kind") == "attraction"}
    names.discard("")
    return names


# ---------------- 校验 ----------------

def validate_draft(conn, *, area_id: str, kind: str, title: str, content: str,
                   fields: dict, task_id: int | None = None, draft_id: int | None = None,
                   extra_attraction_names: set[str] | None = None) -> list[dict]:
    """校验单条草稿并返回问题列表：[{level, code, field, message}]。"""
    issues: list[dict] = []

    def issue(level: str, code: str, field: str, message: str) -> None:
        issues.append({"level": level, "code": code, "field": field, "message": message})

    if kind == "knowledge":
        if not str(title or "").strip():
            issue("error", "missing_title", "title", "知识块缺少标题")
        text = str(content or "").strip()
        if not text:
            issue("error", "missing_content", "content", "知识块缺少正文内容")
        else:
            existing = conn.execute(
                """SELECT c.id FROM knowledge_chunk c JOIN knowledge_doc d ON d.id=c.doc_id
                   WHERE c.area_id=? AND c.status='approved'
                     AND c.chunking_version=d.chunking_version
                     AND c.content=?""", (area_id, text)).fetchone()
            if existing:
                issue("warn", "duplicate", "content",
                      "与前一个知识块内容完全相同，发布时会跳过，不会重复入库")
            pending_dups = rows(conn, """SELECT id FROM import_draft
                                         WHERE area_id=? AND kind='knowledge' AND status='pending'
                                           AND content=? AND id != ?""",
                                (area_id, text, int(draft_id or 0)))
            if pending_dups:
                issue("warn", "duplicate_draft", "content",
                      "与另一条待审核知识块正文相同，发布时只保留第一条")
        return issues

    if kind == "attraction":
        name = _clean(fields.get("name"))[:FIELD_LIMITS["name"]]
        if not name:
            issue("error", "missing_name", "fields.name", "景点缺少名称")
        has_any = any(_clean(fields.get(field_name)) for field_name in ATTACHMENT_FIELDS)
        if not has_any:
            issue("error", "empty_fields", "fields", "景点至少需要填写一个字段")
        for field_name, limit in FIELD_LIMITS.items():
            value = _clean(fields.get(field_name))
            if len(str(fields.get(field_name) or "")) > limit:
                issue("error", f"too_long_{field_name}", f"fields.{field_name}",
                      f"字段 {field_name} 超过 {limit} 字上限")
            del value
        if name:
            target_task = task_id
            if target_task is None and draft_id is not None:
                found = conn.execute("SELECT task_id FROM import_draft WHERE id=?",
                                     (int(draft_id),)).fetchone()
                target_task = found["task_id"] if found else None
            if target_task is not None:
                same = rows(conn, """SELECT id FROM import_draft
                                     WHERE task_id=? AND kind='attraction' AND status='pending'
                                       AND id != ?""", (target_task, int(draft_id or 0)))
                for item in same:
                    other_fields = _loads(conn.execute(
                        "SELECT fields_json FROM import_draft WHERE id=?",
                        (item["id"],)).fetchone()[0], {})
                    if _clean(other_fields.get("name")) == name:
                        issue("error", "duplicate_in_task", "fields.name",
                              f"同一任务中已存在同名景点「{name}」，请合并或改名")
                        break
            existing = conn.execute(
                "SELECT id FROM attraction WHERE area_id=? AND name=?",
                (area_id, name)).fetchone()
            if existing:
                issue("warn", "existing_attraction", "fields.name",
                      f"景点「{name}」已存在，发布时只补全空字段，不覆盖已有内容")
        return issues

    if kind == "performance":
        name = _clean(fields.get("attraction_name"))[:80]
        if not name:
            issue("error", "missing_attraction", "fields.attraction_name", "演出场次缺少关联景点名")
        show_time = _clean(fields.get("show_time"))[:10]
        if not show_time:
            issue("error", "missing_show_time", "fields.show_time", "演出场次缺少时间（HH:MM）")
        elif not TIME_RE.match(show_time):
            issue("error", "bad_show_time", "fields.show_time", "时间格式应为 HH:MM（00:00–23:59）")
        duration = fields.get("duration_min")
        if duration not in (None, ""):
            try:
                value = int(duration)
                if value < 1 or value > 600:
                    raise ValueError
            except (TypeError, ValueError):
                issue("error", "bad_duration", "fields.duration_min",
                      "时长应为 1–600 之间的整数（分钟）")
        if name:
            known = {row["name"].strip() for row in rows(
                conn, "SELECT name FROM attraction WHERE area_id=?", (area_id,))}
            pending_names = set(extra_attraction_names or set())
            target_task = task_id
            if target_task is None and draft_id is not None:
                found = conn.execute("SELECT task_id FROM import_draft WHERE id=?",
                                     (int(draft_id),)).fetchone()
                target_task = found["task_id"] if found else None
            if target_task is not None:
                for item in rows(conn, """SELECT fields_json FROM import_draft
                                          WHERE task_id=? AND kind='attraction'
                                            AND status IN ('pending','published')""", (target_task,)):
                    pending_names.add(_clean(_loads(item["fields_json"], {}).get("name")))
            if name not in known and name not in pending_names:
                issue("error", "unknown_attraction", "fields.attraction_name",
                      f"找不到景点「{name}」：请先发布对应景点草稿，或把名称改成已存在的景点")
        return issues

    return issues


def _has_error(issues: list[dict]) -> bool:
    return any(item.get("level") == "error" for item in issues)


# ---------------- worker ----------------

_worker_lock = threading.Lock()
_worker_thread: threading.Thread | None = None
_stop_event = threading.Event()
_wake_event = threading.Event()


def _loop() -> None:
    while not _stop_event.is_set():
        try:
            busy = run_pending(limit=1)
        except Exception:  # noqa: BLE001 worker 不能因为单次异常退出
            logger.exception("资料导入 worker 轮询异常")
            busy = 0
        if not busy:
            _wake_event.wait(max(0.1, _cfg_float("poll_seconds", 0.5)))
            _wake_event.clear()


def start_worker() -> bool:
    """启动进程内后台 worker（幂等）。配置 imports.worker_enabled=false 时不启动。"""
    global _worker_thread
    if not _cfg_bool("worker_enabled", False):
        return False
    with _worker_lock:
        if _worker_thread and _worker_thread.is_alive():
            return True
        requeue_interrupted()
        _stop_event.clear()
        _worker_thread = threading.Thread(target=_loop, name="vistavoice-imports", daemon=True)
        _worker_thread.start()
        return True


def stop_worker() -> None:
    global _worker_thread
    with _worker_lock:
        thread = _worker_thread
        _worker_thread = None
    if not thread:
        return
    _stop_event.set()
    _wake_event.set()
    thread.join(timeout=3)


def notify_worker() -> None:
    _wake_event.set()


def requeue_interrupted() -> int:
    """服务重启后把上次停在解析/抽取中的任务重新排队。"""
    with session() as conn:
        cur = conn.execute(
            """UPDATE import_task
               SET status='queued', progress=0, error='服务重启，任务已重新排队',
                   updated_at=datetime('now','localtime')
               WHERE status IN ('parsing','extracting')""")
        return int(cur.rowcount or 0)


def run_pending(limit: int = 3) -> int:
    """消费队列里的排队任务（测试可同步调用）；返回处理的任务数。"""
    with session() as conn:
        found = conn.execute(
            "SELECT id FROM import_task WHERE status='queued' ORDER BY id LIMIT ?",
            (max(1, int(limit)),)).fetchall()
    ids = [int(item["id"]) for item in found]
    done = 0
    for task_id in ids:
        process_task(task_id)
        done += 1
    return done


def process_task(task_id: int) -> str:
    """执行一个导入任务：解析 → LLM 草稿 → 等待审核；失败落库可读原因。"""
    task_id = int(task_id)
    try:
        with session() as conn:
            cur = conn.execute(
                """UPDATE import_task
                   SET status='parsing', progress=5, error='', updated_at=datetime('now','localtime')
                   WHERE id=? AND status='queued'""", (task_id,))
            if not int(cur.rowcount or 0):
                return "skipped"
            task = _task_row(conn, task_id)
            area = conn.execute("SELECT name FROM scenic_area WHERE id=?", (task["area_id"],)).fetchone()
            area_name = area["name"] if area else task["area_id"]
        data = _source_path(task).read_bytes()
        parsed = detect_and_parse(task["filename"], data)
        meta = _task_meta(task)
        meta.update({"format": parsed.get("format"), "doc_kind_label": parsed.get("doc_kind_label"),
                     "truncated": bool(parsed.get("truncated")),
                     "parsed_chars": parsed.get("chars"), "parsed_blocks": parsed.get("blocks")})
        with session() as conn:
            conn.execute(
                """UPDATE import_task
                   SET doc_kind=?, parsed_chars=?, parsed_blocks=?, meta_json=?,
                       status='extracting', progress=30, updated_at=datetime('now','localtime')
                   WHERE id=?""",
                (parsed.get("doc_kind") or "long_doc", int(parsed.get("chars") or 0),
                 int(parsed.get("blocks") or 0), json.dumps(meta, ensure_ascii=False), task_id))

        raws, extract_meta = _extract(area_name, parsed["text"])
        meta.update(extract_meta)
        doc_title, doc_type, draft_dicts = _normalize_extraction(raws)
        if not draft_dicts:
            raise ImportFailure("大模型没有从资料里整理出任何草稿（知识块/景点/演出均为空），请检查资料内容后重试", 422)
        if not meta.get("format"):
            meta["format"] = parsed.get("format")
        meta.update({"doc_title": doc_title, "doc_type": doc_type,
                     "drafts_by_kind": _count_kinds(draft_dicts)})
        with session() as conn:
            area_id = _task_row(conn, task_id)["area_id"]
            existing_attrs = _attr_map(conn, area_id)
            # 重新生成：只清掉旧的待审核草稿，已发布/已丢弃的保留
            conn.execute("DELETE FROM import_draft WHERE task_id=? AND status='pending'", (task_id,))
            pending_attr_names = _pending_attraction_names(conn, task_id, draft_dicts)
            next_seq = 0
            for draft in draft_dicts:
                kind = draft["kind"]
                fields = draft.get("fields") or {}
                title = draft.get("title") or ""
                content = draft.get("content") or ""
                if kind == "knowledge":
                    attr_name = _clean(fields.get("attraction_name"))
                    fields["attraction_id"] = (existing_attrs.get(attr_name) or {}).get("id") or ""
                issues = validate_draft(
                    conn, area_id=area_id, kind=kind, title=title, content=content,
                    fields=fields, task_id=task_id, extra_attraction_names=pending_attr_names)
                conn.execute(
                    """INSERT INTO import_draft
                       (task_id, area_id, kind, title, content, fields_json, issues_json,
                        fingerprint, status, seq, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, datetime('now','localtime'))""",
                    (task_id, area_id, kind, title[:160], content,
                     json.dumps(fields, ensure_ascii=False),
                     json.dumps(issues, ensure_ascii=False), draft.get("fingerprint") or "",
                     next_seq))
                next_seq += 1
            conn.execute(
                """UPDATE import_task
                   SET status='draft_ready', progress=100, draft_count=?, error='',
                       meta_json=?, updated_at=datetime('now','localtime')
                   WHERE id=?""",
                (len(draft_dicts), json.dumps(meta, ensure_ascii=False), task_id))
        logger.info("资料导入任务 %s 草稿就绪：%d 条（%s）", task_id, len(draft_dicts), meta.get("drafts_by_kind"))
        return "draft_ready"
    except Exception as exc:  # noqa: BLE001 任何失败都落库成可读原因
        message = exc.message if isinstance(exc, ImportFailure) else str(exc)
        logger.warning("资料导入任务 %s 失败：%s", task_id, message)
        try:
            with session() as conn:
                conn.execute(
                    """UPDATE import_task
                       SET status='failed', progress=100, error=?, updated_at=datetime('now','localtime')
                       WHERE id=?""", (message[:500], task_id))
        except Exception:  # noqa: BLE001 落库失败只记日志
            logger.exception("写入导入任务失败状态出错 task=%s", task_id)
        return "failed"


def _count_kinds(drafts: list[dict]) -> dict:
    counts: dict[str, int] = {}
    for draft in drafts:
        counts[draft["kind"]] = counts.get(draft["kind"], 0) + 1
    return counts


# ---------------- 审核：编辑 / 拆分 / 合并 / 丢弃 ----------------

def _draft_row(conn, draft_id: int) -> dict:
    found = conn.execute("SELECT * FROM import_draft WHERE id=?", (int(draft_id),)).fetchone()
    if not found:
        raise ImportFailure("草稿不存在", 404)
    return dict(found)


def _refresh_task_count(conn, task_id: int) -> None:
    conn.execute(
        """UPDATE import_task
           SET draft_count=(SELECT COUNT(*) FROM import_draft WHERE task_id=?),
               updated_at=datetime('now','localtime')
           WHERE id=?""", (task_id, task_id))


def _revalidate_and_save(conn, draft: dict) -> dict:
    task_id = draft["task_id"]
    fields = draft["fields"]
    issues = validate_draft(
        conn, area_id=draft["area_id"], kind=draft["kind"], title=draft["title"],
        content=draft["content"], fields=fields, task_id=task_id, draft_id=draft["id"])
    fp = draft.get("fingerprint") or ""
    if draft["kind"] == "knowledge":
        fp = _fingerprint("knowledge", json.dumps(fields, ensure_ascii=False, sort_keys=True),
                          re.sub(r"\s+", "", draft["content"]))
    conn.execute(
        """UPDATE import_draft SET title=?, content=?, fields_json=?, issues_json=?,
               fingerprint=?, updated_at=datetime('now','localtime')
           WHERE id=?""",
        (draft["title"], draft["content"], json.dumps(fields, ensure_ascii=False),
         json.dumps(issues, ensure_ascii=False), fp, draft["id"]))
    return draft_payload(_draft_row(conn, draft["id"]))


def update_draft(conn, draft_id: int, updates: dict) -> dict:
    draft = _draft_row(conn, draft_id)
    if draft["status"] != "pending":
        raise ImportFailure("只有待审核的草稿可以修改", 409)
    fields = _loads(draft["fields_json"], {})
    kind = draft["kind"]
    if "title" in updates and updates["title"] is not None and kind == "knowledge":
        draft["title"] = _clean(updates["title"])[:160] or draft["title"]
    if "content" in updates and updates["content"] is not None:
        if kind == "knowledge":
            draft["content"] = _clean_block(updates["content"])[:KNOWLEDGE_MAX_CHARS]
        elif kind in ("attraction", "performance"):
            draft["content"] = _clean_block(updates["content"])[:1500]
    if isinstance(updates.get("fields"), dict):
        incoming = updates["fields"]
        if kind == "knowledge":
            attr_name = _clean(incoming.get("attraction_name"))[:80]
            fields["attraction_name"] = attr_name
            fields["attraction_id"] = ""
        elif kind == "attraction":
            for name in ("name", *ATTACHMENT_FIELDS):
                if name in incoming:
                    fields[name] = _clean(incoming.get(name))[:FIELD_LIMITS.get(name, 1500)]
            draft["title"] = (fields.get("name") or "（未命名景点）")[:120]
        elif kind == "performance":
            if "attraction_name" in incoming:
                fields["attraction_name"] = _clean(incoming.get("attraction_name"))[:80]
            if "show_time" in incoming:
                fields["show_time"] = _clean(incoming.get("show_time"))[:10]
            if "note" in incoming:
                fields["note"] = _clean(incoming.get("note"))[:300]
                draft["content"] = fields["note"]
            if "duration_min" in incoming:
                value = incoming.get("duration_min")
                if value in (None, ""):
                    fields["duration_min"] = None
                else:
                    try:
                        fields["duration_min"] = int(value)
                    except (TypeError, ValueError):
                        fields["duration_min"] = value
            draft["title"] = f"{fields.get('attraction_name') or '未知景点'} · {fields.get('show_time') or '时间未填'}"[:120]
    draft["fields"] = fields
    return _revalidate_and_save(conn, draft)


def discard_draft(conn, draft_id: int) -> dict:
    draft = _draft_row(conn, draft_id)
    if draft["status"] == "published":
        raise ImportFailure("已发布的草稿不能丢弃；如需下架请到知识库/景点管理处理", 409)
    conn.execute("""UPDATE import_draft SET status='discarded', updated_at=datetime('now','localtime')
                    WHERE id=?""", (draft["id"],))
    return draft_payload(_draft_row(conn, draft["id"]))


def restore_draft(conn, draft_id: int) -> dict:
    draft = _draft_row(conn, draft_id)
    if draft["status"] == "published":
        raise ImportFailure("已发布的草稿无需恢复", 409)
    conn.execute("""UPDATE import_draft SET status='pending', updated_at=datetime('now','localtime')
                    WHERE id=?""", (draft["id"],))
    return draft_payload(_draft_row(conn, draft["id"]))


def split_knowledge_draft(conn, draft_id: int, at: int, title: str | None = None) -> dict:
    draft = _draft_row(conn, draft_id)
    if draft["kind"] != "knowledge":
        raise ImportFailure("只有知识块草稿可以拆分", 422)
    if draft["status"] != "pending":
        raise ImportFailure("只有待审核的草稿可以拆分", 409)
    content = draft["content"]
    try:
        position = int(at)
    except (TypeError, ValueError):
        raise ImportFailure("拆分位置必须是整数", 422) from None
    if position <= 0 or position >= len(content):
        raise ImportFailure(f"拆分位置需在 1~{max(1, len(content) - 1)} 之间", 422)
    first, second = content[:position].strip(), content[position:].strip()
    if not first or not second:
        raise ImportFailure("拆分后的两段都不能为空", 422)
    task_id = draft["task_id"]
    new_title = (_clean(title) or (draft["title"] + "（续）"))[:120]
    conn.execute("UPDATE import_draft SET seq=seq+1 WHERE task_id=? AND seq>?",
                 (task_id, draft["seq"]))
    fields = _loads(draft["fields_json"], {})
    issues = validate_draft(conn, area_id=draft["area_id"], kind="knowledge",
                            title=new_title, content=second, fields=fields, task_id=task_id)
    cur = conn.execute(
        """INSERT INTO import_draft
           (task_id, area_id, kind, title, content, fields_json, issues_json, fingerprint,
            status, seq, updated_at)
           VALUES (?, ?, 'knowledge', ?, ?, ?, ?, ?, 'pending', ?,
                   datetime('now','localtime'))""",
        (task_id, draft["area_id"], new_title, second, json.dumps(fields, ensure_ascii=False),
         json.dumps(issues, ensure_ascii=False), _fingerprint("knowledge", second[:80]),
         draft["seq"] + 1))
    draft["content"] = first
    draft["fields"] = fields
    updated = _revalidate_and_save(conn, draft)
    _refresh_task_count(conn, task_id)
    return {"draft": updated, "created": draft_payload(_draft_row(conn, int(cur.lastrowid)))}


def merge_knowledge_drafts(conn, draft_ids: list[int], title: str | None = None) -> dict:
    ids = [int(item) for item in (draft_ids or [])]
    if len(ids) < 2:
        raise ImportFailure("至少选择两条知识块草稿才能合并", 422)
    drafts = [_draft_row(conn, draft_id) for draft_id in ids]
    if len({d["task_id"] for d in drafts}) != 1 or len({d["area_id"] for d in drafts}) != 1:
        raise ImportFailure("只能合并同一任务、同一景区下的草稿", 422)
    if any(d["kind"] != "knowledge" for d in drafts):
        raise ImportFailure("只有知识块草稿可以合并", 422)
    if any(d["status"] != "pending" for d in drafts):
        raise ImportFailure("只有待审核的草稿可以合并", 409)
    drafts.sort(key=lambda item: (int(item["seq"]), int(item["id"])))
    content = "\n\n".join(d["content"].strip() for d in drafts if d["content"].strip())
    if len(content) > KNOWLEDGE_MAX_CHARS:
        raise ImportFailure(f"合并后的正文超过 {KNOWLEDGE_MAX_CHARS} 字上限，请先删减内容", 422)
    first = drafts[0]
    first["content"] = content
    first["fields"] = _loads(first["fields_json"], {})
    if title:
        first["title"] = _clean(title)[:120]
    saved = _revalidate_and_save(conn, first)
    for other in drafts[1:]:
        conn.execute("DELETE FROM import_draft WHERE id=?", (other["id"],))
    _refresh_task_count(conn, first["task_id"])
    return saved


# ---------------- 发布 ----------------

def publish_task(conn, task_id: int, actor: str = "",
                 draft_ids: list[int] | None = None) -> dict:
    """发布所选（默认全部待审）草稿；单事务，任何错误由调用方回滚。幂等。"""
    task = _task_row(conn, task_id)
    if task["status"] in ("queued", "parsing", "extracting"):
        raise ImportFailure("任务仍在生成草稿，请稍候再发布", 409)
    if task["status"] == "failed":
        raise ImportFailure("任务失败，不能发布；请先重试生成草稿", 409)
    all_drafts = _draft_rows(conn, task_id)
    if draft_ids is not None:
        wanted = {int(item) for item in draft_ids}
        selected = [d for d in all_drafts if d["id"] in wanted]
        if len(selected) != len(wanted):
            raise ImportFailure("所选草稿不存在或不属于该任务", 422)
    else:
        selected = all_drafts
    pending = [d for d in selected if d["status"] == "pending"]
    summary = {"knowledge_chunks": 0, "knowledge_skipped": 0, "docs": 0,
               "attractions_created": 0, "attractions_updated": 0,
               "performances": 0, "performances_skipped": 0,
               "published_drafts": 0, "already_published": False}
    if not pending:
        if task["status"] == "published" or any(d["status"] == "published" for d in selected):
            summary["already_published"] = True
            summary["task"] = task_payload(conn, _task_row(conn, task_id))
            return summary
        raise ImportFailure("没有可发布的待审核草稿；请先生成草稿或修正校验问题", 422)

    blocked = [d for d in pending if _has_error(d["issues"])]
    if blocked:
        titles = "、".join(f"「{d['title']}」" for d in blocked[:3])
        raise ImportFailure(
            f"有 {len(blocked)} 条草稿存在未修正的错误（如 {titles}），请先修改或丢弃后再发布", 422)

    area_id = task["area_id"]
    meta = _task_meta(task)
    version = f"import-{task_id}"
    now = _now()

    # 1) 知识块：创建/复用任务文档，按内容去重后写入并向量化
    knowledge = [d for d in pending if d["kind"] == "knowledge"]
    doc_id = task.get("knowledge_doc_id")
    if knowledge:
        if doc_id:
            exists = conn.execute("SELECT id FROM knowledge_doc WHERE id=?", (doc_id,)).fetchone()
            if not exists:
                doc_id = None
        if not doc_id:
            base_name = _clean(meta.get("doc_title")) or Path(task["filename"]).stem
            doc_name = base_name[:120]
            taken = conn.execute(
                "SELECT 1 FROM knowledge_doc WHERE area_id=? AND name=?",
                (area_id, doc_name)).fetchone()
            if taken:
                doc_name = f"{doc_name[:100]}（导入 #{task_id}）"
            doc_id = create_doc(
                conn, area_id, doc_name, task.get("doc_kind") or "long_doc",
                source_file=task["filename"], file_size=int(task.get("file_size") or 0),
                status="pending",
                note=f"资料自动导入任务 #{task_id}，人工审核发布（{actor or '管理员'}）",
                version=version)
            summary["docs"] = 1
        existing_by_content: dict[str, int] = {}
        for item in rows(conn, """SELECT c.id, c.content FROM knowledge_chunk c
                                  JOIN knowledge_doc d ON d.id=c.doc_id
                                  WHERE c.area_id=? AND c.status='approved'
                                    AND c.chunking_version=d.chunking_version""", (area_id,)):
            existing_by_content.setdefault(re.sub(r"\s+", "", item["content"] or ""), int(item["id"]))
        attr_map = _attr_map(conn, area_id)
        chunks: list[_Chunk] = []
        chunk_drafts: list[dict] = []
        for draft in knowledge:
            key = re.sub(r"\s+", "", draft["content"] or "")
            if key in existing_by_content:
                conn.execute(
                    """UPDATE import_draft SET status='published', published_ref=?,
                           published_at=?, published_by=?, updated_at=? WHERE id=?""",
                    (str(existing_by_content[key]), now, (actor or "")[:60], now, draft["id"]))
                summary["knowledge_skipped"] += 1
                summary["published_drafts"] += 1
                continue
            fields = draft["fields"]
            attraction_id = ""
            attr_name = _clean(fields.get("attraction_name"))
            if attr_name and attr_name in attr_map:
                attraction_id = attr_map[attr_name]["id"]
            elif fields.get("attraction_id"):
                attr_name_found = conn.execute(
                    "SELECT id FROM attraction WHERE id=? AND area_id=?",
                    (fields.get("attraction_id"), area_id)).fetchone()
                attraction_id = (attr_name_found or {}).get("id", "") if attr_name_found else ""
            chunks.append(_Chunk(title=draft["title"], content=draft["content"],
                                 parent_text="", attraction_id=attraction_id or None,
                                 strategy="import", version=version))
            chunk_drafts.append(draft)
            existing_by_content[key] = -1  # 同一批里重复的只写一次
        if chunks:
            start_seq = int(conn.execute(
                "SELECT COALESCE(MAX(seq), -1) FROM knowledge_chunk WHERE doc_id=? AND chunking_version=?",
                (doc_id, version)).fetchone()[0]) + 1
            add_chunks(conn, doc_id, area_id, chunks, start_seq=start_seq,
                       status="approved", version=version, activate=True)
            written = rows(conn, """SELECT id, title, content FROM knowledge_chunk
                                    WHERE doc_id=? AND chunking_version=? ORDER BY seq, id""",
                           (doc_id, version))
            lookup = {(item["title"], item["content"]): int(item["id"]) for item in written}
            for draft in chunk_drafts:
                chunk_id = lookup.get((draft["title"], draft["content"]))
                conn.execute(
                    """UPDATE import_draft SET status='published', published_ref=?,
                           published_at=?, published_by=?, updated_at=? WHERE id=?""",
                    (str(chunk_id or ""), now, (actor or "")[:60], now, draft["id"]))
                summary["knowledge_chunks"] += 1
                summary["published_drafts"] += 1
            conn.execute(
                """UPDATE knowledge_doc
                   SET note=?, chunk_count=(SELECT COUNT(*) FROM knowledge_chunk
                                            WHERE doc_id=? AND chunking_version=?)
                   WHERE id=?""",
                (f"资料自动导入任务 #{task_id}，人工审核发布（{actor or '管理员'}）",
                 doc_id, version, doc_id))
            refresh_doc_status(conn, doc_id)

    # 2) 景点：同名只补空字段，新景点插入；按名称解析知识点关联
    attraction_drafts = [d for d in pending if d["kind"] == "attraction"]
    if attraction_drafts:
        existing = {row["name"].strip(): row for row in rows(
            conn, "SELECT * FROM attraction WHERE area_id=?", (area_id,))}
        next_order = int(conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) FROM attraction WHERE area_id=?",
            (area_id,)).fetchone()[0]) + 1
        for draft in attraction_drafts:
            fields = draft["fields"]
            name = _clean(fields.get("name"))[:FIELD_LIMITS["name"]]
            hit = existing.get(name)
            if hit:
                fills = {key: _clean(fields.get(key)) for key in ATTACHMENT_FIELDS
                         if _clean(fields.get(key)) and not (hit.get(key) or "").strip()}
                if fills:
                    assignments = ", ".join(f"{key}=?" for key in fills)
                    conn.execute(f"UPDATE attraction SET {assignments} WHERE id=?",
                                 (*fills.values(), hit["id"]))
                    summary["attractions_updated"] += 1
                attr_id = hit["id"]
            else:
                attr_id = "att-" + hashlib.md5(f"{area_id}|{name}".encode("utf-8")).hexdigest()[:10]
                if conn.execute("SELECT 1 FROM attraction WHERE id=?", (attr_id,)).fetchone():
                    raise ImportFailure(f"景点「{name}」的编号与已有数据冲突，请修改名称后重试", 422)
                conn.execute(
                    """INSERT INTO attraction
                       (id, area_id, name, location, params, core_function, culture,
                        detail, highlights, performance_info, remark, sort_order)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (attr_id, area_id, name,
                     *(_clean(fields.get(key)) for key in ATTACHMENT_FIELDS), next_order))
                next_order += 1
                existing[name] = {"id": attr_id, **fields, "name": name}
                summary["attractions_created"] += 1
            conn.execute(
                """UPDATE import_draft SET status='published', published_ref=?,
                       published_at=?, published_by=?, updated_at=? WHERE id=?""",
                (attr_id, now, (actor or "")[:60], now, draft["id"]))
            summary["published_drafts"] += 1
    attr_map = _attr_map(conn, area_id)
    # 知识点草稿可能关联了本次刚发布的景点：景点写完后按名称回填知识的 attraction_id，
    # 这样路线讲解（按 attraction_id 取知识块）也能立刻用上新资料。
    if knowledge and doc_id:
        for draft in knowledge:
            attr_name = _clean((draft.get("fields") or {}).get("attraction_name"))
            if attr_name and attr_name in attr_map:
                conn.execute(
                    """UPDATE knowledge_chunk SET attraction_id=?
                       WHERE doc_id=? AND chunking_version=? AND title=? AND content=?""",
                    (attr_map[attr_name]["id"], doc_id, version,
                     draft["title"], draft["content"]))

    # 3) 演出场次：关联景点已存在（或本次已创建），重复场次跳过
    performance_drafts = [d for d in pending if d["kind"] == "performance"]
    for draft in performance_drafts:
        fields = draft["fields"]
        name = _clean(fields.get("attraction_name"))[:80]
        attr_id = (attr_map.get(name) or {}).get("id")
        if not attr_id and fields.get("attraction_id"):
            found_attr = conn.execute(
                "SELECT id FROM attraction WHERE id=? AND area_id=?",
                (fields.get("attraction_id"), area_id)).fetchone()
            attr_id = found_attr["id"] if found_attr else None
        if not attr_id:
            raise ImportFailure(f"演出场次「{draft['title']}」关联的景点「{name}」不存在，请先发布对应景点草稿或修正名称", 422)
        show_time = _clean(fields.get("show_time"))[:10]
        duration = fields.get("duration_min")
        duration = int(duration) if duration not in (None, "") else None
        note = _clean(fields.get("note"))[:300]
        duplicate = conn.execute(
            """SELECT 1 FROM performance
               WHERE attraction_id=? AND show_time=? AND COALESCE(note,'')=?""",
            (attr_id, show_time, note)).fetchone()
        if duplicate:
            summary["performances_skipped"] += 1
        else:
            conn.execute(
                "INSERT INTO performance (attraction_id, show_time, duration_min, note) VALUES (?, ?, ?, ?)",
                (attr_id, show_time, duration, note))
            summary["performances"] += 1
        conn.execute(
            """UPDATE import_draft SET status='published', published_ref=?,
                   published_at=?, published_by=?, updated_at=? WHERE id=?""",
            (f"{attr_id}:{show_time}", now, (actor or "")[:60], now, draft["id"]))
        summary["published_drafts"] += 1

    # 4) 任务与草稿汇总
    remaining = conn.execute(
        "SELECT COUNT(*) FROM import_draft WHERE task_id=? AND status='pending'", (task_id,)).fetchone()[0]
    published_total = conn.execute(
        "SELECT COUNT(*) FROM import_draft WHERE task_id=? AND status='published'", (task_id,)).fetchone()[0]
    status = "draft_ready" if remaining else "published"
    conn.execute(
        """UPDATE import_task
           SET status=?, knowledge_doc_id=COALESCE(?, knowledge_doc_id),
               published_count=?, published_by=CASE WHEN ?<>'' THEN ? ELSE published_by END,
               published_at=COALESCE(published_at, ?), updated_at=?
           WHERE id=?""",
        (status, doc_id, int(published_total),
         actor or "", (actor or "")[:60], now, now, task_id))
    summary["task"] = task_payload(conn, _task_row(conn, task_id))
    return summary


def discard_task(conn, task_id: int, actor: str = "") -> dict:
    task = _task_row(conn, task_id)
    if task["status"] in ("queued", "parsing", "extracting"):
        raise ImportFailure("任务仍在进行中，等结束后再丢弃", 409)
    conn.execute("""UPDATE import_draft SET status='discarded', updated_at=datetime('now','localtime')
                    WHERE task_id=? AND status='pending'""", (task_id,))
    remaining = conn.execute(
        "SELECT COUNT(*) FROM import_draft WHERE task_id=? AND status='pending'", (task_id,)).fetchone()[0]
    published = conn.execute(
        "SELECT COUNT(*) FROM import_draft WHERE task_id=? AND status='published'", (task_id,)).fetchone()[0]
    status = "draft_ready" if remaining else ("published" if published else "discarded")
    conn.execute(
        """UPDATE import_task SET status=?, updated_at=datetime('now','localtime') WHERE id=?""",
        (status, task_id))
    return task_payload(conn, _task_row(conn, task_id))


def retry_task(conn, task_id: int, actor: str = "") -> dict:
    task = _task_row(conn, task_id)
    if task["status"] in ("queued", "parsing", "extracting"):
        raise ImportFailure("任务正在进行中，请稍候", 409)
    conn.execute("DELETE FROM import_draft WHERE task_id=? AND status='pending'", (task_id,))
    conn.execute(
        """UPDATE import_task SET status='queued', progress=0, error='',
               updated_at=datetime('now','localtime') WHERE id=?""", (task_id,))
    return task_payload(conn, _task_row(conn, task_id))
