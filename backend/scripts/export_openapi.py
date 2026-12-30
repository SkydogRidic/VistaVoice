# -*- coding: utf-8 -*-
"""导出当前 OpenAPI 契约到 docs/phase3/openapi.json（前两阶段契约保留在 docs/phase1、phase2）。

在 backend/ 目录运行：
    python scripts/export_openapi.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402


def main() -> int:
    out = ROOT.parent / "docs" / "phase3" / "openapi.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    schema = app.openapi()
    schema["info"]["version"] = app.version
    out.write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n",
                   encoding="utf-8", newline="\n")
    print(f"written {out} ({len(schema.get('paths', {}))} paths)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
