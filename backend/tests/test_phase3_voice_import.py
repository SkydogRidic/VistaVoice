# -*- coding: utf-8 -*-
"""第三阶段：路线/定位账号关联、ASR 契约、回答语音、资料自动导入与审核发布。"""
from __future__ import annotations

import hashlib
import io
import json
import threading
import uuid
from pathlib import Path
from types import SimpleNamespace

import docx
import openpyxl
import pytest
from fastapi.testclient import TestClient

from app.config import get_config
from app.db import rows, session
from app.main import app
from app.services import asr, imports, llm, voice

LLM_JSON = {
    "doc_title": "测试资料",
    "doc_type": "long_doc",
    "knowledge_chunks": [
        {"title": "测试大佛", "content": "测试大佛位于景区中心，高约八十八米，是必看景点。",
         "attraction_name": "测试大佛"},
        {"title": "测试大佛", "content": "测试大佛位于景区中心，高约八十八米，是必看景点。",
         "attraction_name": "测试大佛"},
        {"title": "缺正文", "content": "", "attraction_name": ""},
    ],
    "attractions": [
        {"name": "测试大佛", "location": "景区中心", "core_function": "礼佛祈福",
         "culture": "佛教文化", "detail": "高约八十八米，是景区标志。",
         "highlights": "登高远眺", "performance_info": "每日 10:00 有祈福仪式，时长约 15 分钟。",
         "remark": ""},
        {"name": "测试禅街", "location": "入口附近", "core_function": "休闲购物",
         "culture": "", "detail": "", "highlights": "", "performance_info": "", "remark": ""},
        {"location": "没有名字", "core_function": "缺失名称测试"},
    ],
    "performances": [
        {"attraction_name": "测试大佛", "show_time": "10:00", "duration_min": 15,
         "note": "每日 10:00 祈福仪式"},
        {"attraction_name": "测试大佛", "show_time": "25:99", "duration_min": 15,
         "note": "非法时间"},
        {"attraction_name": "不存在的景点", "show_time": "12:00", "duration_min": 20,
         "note": "关联景点不存在"},
    ],
}


def _admin(client: TestClient) -> dict:
    response = client.post("/api/admin/login", json={"username": "admin", "password": "admin"})
    assert response.status_code == 200, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def _guest(client: TestClient) -> dict:
    response = client.post("/api/auth/guest/register", json={
        "username": "p3_" + uuid.uuid4().hex[:10], "password": "guestpass123"})
    assert response.status_code == 201, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def _guest_id(client: TestClient, headers: dict) -> int:
    response = client.get("/api/auth/guest/me", headers=headers)
    assert response.status_code == 200, response.text
    return int(response.json()["id"])


def _new_area(client: TestClient, headers: dict) -> str:
    response = client.post("/api/admin/areas", headers=headers,
                           json={"name": "三阶段景区-" + uuid.uuid4().hex[:8]})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _seed_attractions(area_id: str) -> None:
    names = ["甲景点", "乙景点", "丙景点", "丁景点"]
    with session() as conn:
        for index, name in enumerate(names):
            conn.execute(
                """INSERT INTO attraction
                   (id, area_id, name, sort_order, location, core_function, culture,
                    detail, highlights, performance_info)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (f"{area_id}-{index + 1}", area_id, name, index, f"位置 {index}",
                 "核心功能", "历史文化" * 10, "详细介绍" * 20, "拍照打卡。",
                 "10:00 有演出" if index == 0 else ""))


def _add_voice(conn, provider: str = "doubao", enabled: int = 1) -> str:
    voice_id = "voice_p3_" + uuid.uuid4().hex[:10]
    conn.execute(
        """INSERT INTO voice_profile (id, name, provider, speaker_id, status, enabled)
           VALUES (?, ?, ?, ?, 'ready', ?)""",
        (voice_id, "三阶段声线-" + voice_id[-4:], provider, "S-" + voice_id, enabled))
    return voice_id


def _select_default_voice(client: TestClient, headers: dict, area_id: str, voice_id: str,
                          extra_voice_ids: tuple[str, ...] = ()) -> None:
    data = client.get(f"/api/admin/areas/{area_id}/materials", headers=headers).json()
    body = {
        "avatar_ids": [item["id"] for item in data["avatars"] if item["selected"]],
        "voice_ids": sorted({
            *[item["id"] for item in data["voices"] if item["selected"]],
            voice_id, *extra_voice_ids,
        }),
        "persona_ids": [item["id"] for item in data["personas"] if item["selected"]],
        "default": {**data["default"], "voice_id": voice_id},
    }
    response = client.put(f"/api/admin/areas/{area_id}/materials", headers=headers, json=body)
    assert response.status_code == 200, response.text


def _wav_bytes(seconds: float = 0.2) -> bytes:
    import wave

    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        writer.writeframes(b"\x00\x00" * int(16000 * seconds))
    return buffer.getvalue()


def _make_pdf(text: str = "Lingshan Buddhist Palace guide content 2026") -> bytes:
    lines = [text[i:i + 70] for i in range(0, len(text), 70)]
    content = ("BT /F1 12 Tf 72 720 Td 14 TL "
               + " ".join(f"({line}) Tj T*" for line in lines) + " ET")
    objects = [
        "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
        "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
        ("3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         "/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj"),
        f"4 0 obj << /Length {len(content)} >> stream\n{content}\nendstream endobj",
        "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    ]
    out = "%PDF-1.4\n"
    offsets = []
    for obj in objects:
        offsets.append(len(out))
        out += obj + "\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n"
    out += f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode("latin-1")


def _blank_pdf() -> bytes:
    return _make_pdf(" ")


def _fake_llm(monkeypatch, payload: dict | list | str | None = None):
    """让导入服务认为大模型已配置，并返回给定 JSON（默认 LLM_JSON）。"""
    body = LLM_JSON if payload is None else payload
    text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
    monkeypatch.setattr(llm, "is_configured", lambda: True)
    monkeypatch.setattr(llm, "_settings", lambda: {
        "api_base": "http://fake", "api_key": "k", "model": "fake-model", "timeout": 5,
        "temperature": 0.2, "max_tokens": 800})
    monkeypatch.setattr(llm, "_chat", lambda settings, messages: text)


def _upload(client: TestClient, headers: dict, area_id: str, filename: str,
            data: bytes, content_type: str = "application/octet-stream"):
    return client.post("/api/admin/imports", headers=headers, data={"area_id": area_id},
                       files={"file": (filename, data, content_type)})


# ---------------- 第 15 项：路线与手动定位的记录关联 ----------------

def test_route_and_locate_records_link_guest_and_device():
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        _seed_attractions(area_id)
        guest_headers = _guest(client)
        guest_id = _guest_id(client, guest_headers)

        # 登录游客：路线与定位记录归属账号
        response = client.post("/api/public/routes/recommend", headers=guest_headers,
                               json={"area_id": area_id, "interests": ["历史"], "duration_min": 180})
        assert response.status_code == 201, response.text
        route_ids = [item["id"] for item in response.json()["routes"]]
        with session() as conn:
            found = conn.execute("SELECT guest_user_id, device_id FROM route_plan WHERE id=?",
                                 (route_ids[0],)).fetchone()
            assert found["guest_user_id"] == guest_id
        mine = client.get(f"/api/public/routes/mine?area_id={area_id}", headers=guest_headers)
        assert mine.status_code == 200
        assert set(route_ids).issubset({item["id"] for item in mine.json()["items"]})
        # 登录后选定路线：记录仍归属账号
        assert client.post(f"/api/public/routes/{route_ids[0]}/select",
                           headers=guest_headers).status_code == 200

        located = client.post("/api/public/locate", headers=guest_headers,
                              json={"area_id": area_id, "mode": "manual",
                                    "attraction_id": f"{area_id}-2"})
        assert located.status_code == 200, located.text
        result = located.json()
        assert result["attraction"]["name"] == "乙景点" and result["id"]
        with session() as conn:
            record = conn.execute("SELECT * FROM locate_log WHERE id=?", (result["id"],)).fetchone()
            assert record["guest_user_id"] == guest_id
            assert record["mode"] == "manual" and record["attraction_id"] == f"{area_id}-2"
        history = client.get(f"/api/public/locate/history?area_id={area_id}", headers=guest_headers).json()
        assert history["items"][0]["attraction_name"] == "乙景点"

        # 匿名设备：按设备找回路线/定位，其他设备与登录账号看不到
        device = {"X-Device-Id": "device-" + uuid.uuid4().hex[:8]}
        other = {"X-Device-Id": "device-" + uuid.uuid4().hex[:8]}
        anon = client.post("/api/public/routes/recommend", headers=device,
                           json={"area_id": area_id, "duration_min": 120})
        assert anon.status_code == 201
        anon_ids = [item["id"] for item in anon.json()["routes"]]
        by_device = client.get(f"/api/public/routes/mine?area_id={area_id}", headers=device).json()
        assert set(anon_ids).issubset({item["id"] for item in by_device["items"]})
        by_other = client.get(f"/api/public/routes/mine?area_id={area_id}", headers=other).json()
        assert by_other["items"] == []
        by_guest = client.get(f"/api/public/routes/mine?area_id={area_id}", headers=guest_headers).json()
        assert not ({item["id"] for item in by_guest["items"]} & set(anon_ids))
        # 匿名按路线顺序定位也写入记录
        blind = client.post("/api/public/locate", headers=device,
                            json={"area_id": area_id, "mode": "route", "route_id": anon_ids[0]})
        assert blind.status_code == 200
        device_history = client.get(f"/api/public/locate/history?area_id={area_id}", headers=device).json()
        assert len(device_history["items"]) == 1
        assert client.get(f"/api/public/locate/history?area_id={area_id}", headers=other).json()["items"] == []
        # 不带任何身份时无从属记录，不泄露
        assert client.get("/api/public/routes/mine").json()["items"] == []


# ---------------- 第 16 项：服务端 ASR 契约 ----------------

def _fake_asr_model(text: str = "灵山大佛有多高"):
    class FakeModel:
        def transcribe(self, bio, **kwargs):
            return iter([SimpleNamespace(text=text)]), SimpleNamespace(
                language="zh", duration=1.2)

    return FakeModel()


def test_asr_requires_login_and_validates_format_size_duration(monkeypatch):
    valid_wav = _wav_bytes(0.1)
    real_validate = asr.validate_audio
    with pytest.raises(ValueError, match="不支持的音频格式"):
        real_validate(b"plain text", "a.webm")
    assert asr.sniff_format(valid_wav) == "wav"
    with TestClient(app) as client:
        guest = _guest(client)

        anon = client.post("/api/public/asr/transcribe",
                           files={"file": ("q.wav", valid_wav, "audio/wav")})
        assert anon.status_code == 401

        bad = client.post("/api/public/asr/transcribe", headers=guest,
                          files={"file": ("q.webm", b"not-really-audio", "audio/webm")})
        assert bad.status_code == 422 and "音频格式" in bad.json()["detail"]

        old = client.post("/api/public/asr/transcribe", headers=guest,
                          files={"file": ("q.doc", b"old", "application/msword")})
        assert old.status_code == 422 and "音频格式" in old.json()["detail"]

        monkeypatch.setattr(asr, "validate_audio", lambda data, filename="": "webm")
        monkeypatch.setattr(asr, "_probe_duration", lambda data: 31.5)
        monkeypatch.setattr(asr, "_get_model", lambda: _fake_asr_model())
        too_long = client.post("/api/public/asr/transcribe", headers=guest,
                               files={"file": ("q.webm", b"fake", "audio/webm")})
        assert too_long.status_code == 422 and "30 秒" in too_long.json()["detail"]

        monkeypatch.setattr(asr, "_probe_duration", lambda data: 1.0)
        monkeypatch.setattr(asr, "validate_audio", lambda data, filename="": "wav")
        ok = client.post("/api/public/asr/transcribe", headers=guest,
                         files={"file": ("q.webm", valid_wav, "audio/wav")})
        assert ok.status_code == 200, ok.text
        body = ok.json()
        assert body["text"] == "灵山大佛有多高"
        assert body["format"] == "wav" and body["bytes"] == len(valid_wav)
        assert body["language"] == "zh" and "took_ms" in body and "duration_sec" in body

    # 大小上限（接口校验的 monkeypatch 已随用例结束恢复，这里直接改常量）
    monkeypatch.setattr(asr, "MAX_BYTES", 8)
    with pytest.raises(ValueError, match="20MB"):
        real_validate(valid_wav, "a.wav")


# ---------------- 第 17 项：回答语音合成 ----------------

def test_answer_voice_uses_selected_voice_limits_and_errors(monkeypatch):
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        _seed_attractions(area_id)
        with session() as conn:
            default_voice = _add_voice(conn, "doubao")
            chosen_voice = _add_voice(conn, "local_f5")
        _select_default_voice(client, headers, area_id, default_voice, (chosen_voice,))
        options = client.get(f"/api/public/areas/{area_id}/guide-options").json()
        default = options["default"]

        guest = _guest(client)
        guest_id = _guest_id(client, guest)
        saved = client.put(f"/api/public/areas/{area_id}/guide-config", headers=guest, json={
            "avatar_id": default["avatar_id"], "voice_id": chosen_voice,
            "persona_id": default["persona_id"]})
        assert saved.status_code == 200, saved.text

        anon = client.post("/api/public/voice/answer", json={"area_id": area_id, "text": "你好"})
        assert anon.status_code == 401

        called = {}

        def fake_synth(text, item, speed=1.0, fmt=None, max_chars=300):
            called.update({"text": text, "voice": item["id"], "provider": item["provider"],
                           "speed": speed, "fmt": fmt, "max_chars": max_chars})
            return b"ID3fake", "audio/mpeg"

        monkeypatch.setattr(voice, "synthesize", fake_synth)
        ok = client.post("/api/public/voice/answer", headers=guest,
                         json={"area_id": area_id, "text": "  你好，  介绍一下  大佛。 ", "speed": 1.1})
        assert ok.status_code == 200, ok.text
        assert ok.content == b"ID3fake" and ok.headers["content-type"].startswith("audio/mpeg")
        assert called["voice"] == chosen_voice and called["provider"] == "local_f5"
        assert called["text"] == "你好， 介绍一下 大佛。" and called["speed"] == 1.1
        assert ok.headers["x-vistavoice-truncated"] == "0"
        assert ok.headers["x-vistavoice-voice-id"] == chosen_voice

        # 超过回答上限：在句末截断并标记响应头
        long_text = "这是一段很长的讲解内容。" * 120
        called.clear()
        truncated = client.post("/api/public/voice/answer", headers=guest,
                                json={"area_id": area_id, "text": long_text})
        assert truncated.status_code == 200
        assert truncated.headers["x-vistavoice-truncated"] == "1"
        assert len(called["text"]) <= voice.answer_text_limit()
        assert called["text"].endswith("。")

        # 不在本景区可用范围的声线被拒绝
        other_voice = "voice_not_available"
        blocked = client.post("/api/public/voice/answer", headers=guest,
                              json={"area_id": area_id, "text": "你好", "voice_id": other_voice})
        assert blocked.status_code == 422

        # 供应商失败：可读错误 + Retry-After，不返回空音频
        def broken(text, item, **kwargs):
            raise voice.VoiceError("本机语音合成正忙，请稍后再试", 503)

        monkeypatch.setattr(voice, "synthesize", broken)
        failed = client.post("/api/public/voice/answer", headers=guest,
                             json={"area_id": area_id, "text": "你好"})
        assert failed.status_code == 503
        assert "忙" in failed.json()["detail"]
        assert failed.headers.get("retry-after") == "2"
        assert failed.headers["content-type"].startswith("application/json")

        # 声线停用后不能合成
        with session() as conn:
            conn.execute("UPDATE voice_profile SET enabled=0 WHERE id=?", (chosen_voice,))
        fallback = client.get(f"/api/public/areas/{area_id}/guide-config", headers=guest).json()
        assert fallback["voice_id"] == default_voice  # 停用后自动回退景区默认声线
        disabled = client.post("/api/public/voice/answer", headers=guest,
                               json={"area_id": area_id, "text": "你好", "voice_id": chosen_voice})
        assert disabled.status_code == 422
        del guest_id


def test_tts_text_limit_retry_queue_and_timeouts(monkeypatch):
    text, truncated = voice.prepare_answer_text("短句。")
    assert text == "短句。" and truncated is False
    long_text, truncated = voice.prepare_answer_text("第一句话。" * 40, max_chars=20)
    assert truncated is True and long_text.endswith("。") and len(long_text) <= 20
    hard_text, truncated = voice.prepare_answer_text("无标点的文本" * 20, max_chars=10)
    assert truncated is True and len(hard_text) <= 10

    with pytest.raises(voice.VoiceError) as disabled:
        voice.synthesize("你好", {"provider": "doubao", "status": "ready", "enabled": 0})
    assert disabled.value.status == 409

    # 瞬时 502 重试一次成功
    monkeypatch.setattr(voice.time, "sleep", lambda seconds: None)
    attempts = {"count": 0}

    class FlakyProvider:
        key = "doubao"

        def synthesize(self, text, voice_row, speed=1.0, fmt="mp3"):
            attempts["count"] += 1
            if attempts["count"] == 1:
                raise voice.VoiceError("连接被重置", 502)
            return b"ID3-ok", "audio/mpeg"

    class F5Provider:
        key = "local_f5"

        def synthesize(self, text, voice_row, speed=1.0, fmt="wav"):
            return b"RIFF-ok", "audio/wav"

    from app.services import tts_providers
    monkeypatch.setattr(tts_providers, "provider_for",
                        lambda row: F5Provider() if row.get("provider") == "local_f5"
                        else FlakyProvider())
    assert voice.synthesize("你好", {"provider": "doubao", "status": "ready"}) == (
        b"ID3-ok", "audio/mpeg")
    assert attempts["count"] == 2

    # 本机 F5 并发队列已满：等待超时后 503 可读错误
    gate = threading.BoundedSemaphore(1)
    gate.acquire()
    monkeypatch.setattr(voice, "_tts_gate", lambda: gate)
    monkeypatch.setattr(voice, "_cfg_float",
                        lambda name, default: 0.05 if name == "f5_queue_timeout_sec" else default)
    with pytest.raises(voice.VoiceError) as busy:
        voice.synthesize("你好", {"provider": "local_f5", "status": "ready"})
    assert busy.value.status == 503 and "忙" in busy.value.message
    gate.release()

    # 豆包读取超时映射为 504
    class FailingRequests:
        @staticmethod
        def post(*args, **kwargs):
            raise voice.requests.Timeout("read timed out")

    monkeypatch.setattr(voice, "_tts_headers", lambda model, auth=None: {})
    monkeypatch.setattr(voice.requests, "post", FailingRequests.post)
    with pytest.raises(voice.VoiceError) as timeout:
        voice._synthesize_remote("你好", {"speaker_id": "S1", "model": "m"})
    assert timeout.value.status == 504 and "超时" in timeout.value.message


# ---------------- 第 19 项：上传、解析与类型识别 ----------------

def test_import_upload_rejects_bad_files_without_dirty_tasks(monkeypatch):
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)

        cases = [
            ("old.doc", b"legacy", "另存为 .docx"),
            ("old.xls", b"legacy", "另存为 .xlsx"),
            ("photo.png", b"\x89PNG\r\n\x1a\nfake", "不支持的文件类型"),
            ("fake.docx", b"not a zip", "不是合法的 .docx"),
            ("binary.txt", b"abc\x00def", "不是文本"),
            ("scan.pdf", _blank_pdf(), "文本层"),
        ]
        for filename, data, words in cases:
            response = _upload(client, headers, area_id, filename, data)
            assert response.status_code in (400, 422), (filename, response.text)
            assert words in response.json()["detail"], (filename, response.text)

        empty = _upload(client, headers, area_id, "empty.txt", b"")
        assert empty.status_code == 400

        # 游客行为 Excel 不进入自动导入
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet.append(["tourist_id", "attraction_name", "visit_date", "stay_duration"])
        sheet.append(["T1", "甲景点", "2026-01-01", 30])
        buffer = io.BytesIO()
        workbook.save(buffer)
        behavior = _upload(client, headers, area_id, "behavior.xlsx", buffer.getvalue())
        assert behavior.status_code == 422
        assert "专用入口" in behavior.json()["detail"]

        with session() as conn:
            count = conn.execute("SELECT COUNT(*) FROM import_task WHERE area_id=?",
                                 (area_id,)).fetchone()[0]
            assert count == 0
            drafts = conn.execute("SELECT COUNT(*) FROM import_draft WHERE area_id=?",
                                  (area_id,)).fetchone()[0]
            assert drafts == 0


def test_import_accepts_all_supported_formats_and_detects_kind():
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)

        doc = docx.Document()
        doc.add_heading("灵山游览指南", level=1)
        doc.add_paragraph("灵山大佛高约八十八米，是景区标志性景点。")
        table = doc.add_table(rows=2, cols=2)
        table.rows[0].cells[0].text = "景点ID"
        table.rows[0].cells[1].text = "景点名称"
        table.rows[1].cells[0].text = "LS-001"
        table.rows[1].cells[1].text = "灵山大佛"
        buffer = io.BytesIO()
        doc.save(buffer)
        docx_bytes = buffer.getvalue()

        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet.append(["景点名称", "具体位置", "核心功能"])
        sheet.append(["灵山大佛", "景区中心", "礼佛祈福"])
        xlsx_buffer = io.BytesIO()
        workbook.save(xlsx_buffer)

        formats = [
            ("guide.txt", "灵山大佛高约八十八米。这里介绍大佛的历史与游览要点。".encode("utf-8"),
             "txt", "long_doc"),
            ("guide.md", b"# Guide\n\nLingshan Buddha is about 88 meters tall.", "md", "long_doc"),
            ("guide.csv", "景点名称,具体位置,核心功能\n灵山大佛,景区中心,礼佛祈福\n".encode("utf-8"),
             "csv", "structured"),
            ("guide.docx", docx_bytes, "docx", "structured"),
            ("guide.xlsx", xlsx_buffer.getvalue(), "xlsx", "structured"),
            ("guide.pdf", _make_pdf(), "pdf", "long_doc"),
        ]
        for filename, data, fmt, kind in formats:
            response = _upload(client, headers, area_id, filename, data)
            assert response.status_code == 201, (filename, response.text)
            task = response.json()
            assert task["status"] == "queued"
            assert task["meta"]["format"] == fmt, (filename, task)
            assert task["doc_kind"] == kind, (filename, task)
            assert task["parsed_chars"] > 0
            with session() as conn:
                row = conn.execute("SELECT source_path, file_sha256 FROM import_task WHERE id=?",
                                   (task["id"],)).fetchone()
                assert row["file_sha256"] == hashlib.sha256(data).hexdigest()
                stored = Path(get_config().app.upload_dir) / row["source_path"]
                assert stored.is_file()
        # 同景区同内容重复上传：复用任务，不重复排队
        again = _upload(client, headers, area_id, "guide.md",
                        b"# Guide\n\nLingshan Buddha is about 88 meters tall.")
        assert again.status_code == 200 and again.json()["reused"] is True


# ---------------- 第 20–21 项：LLM 草稿、审核与发布 ----------------

def test_import_draft_generation_validation_review_and_publish(monkeypatch):
    _fake_llm(monkeypatch)
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        _seed_attractions(area_id)
        uploaded = _upload(client, headers, area_id, "guide.txt",
                           "灵山大佛高约八十八米，每日 10:00 有祈福仪式。".encode("utf-8"))
        assert uploaded.status_code == 201, uploaded.text
        task_id = uploaded.json()["id"]

        assert imports.process_task(task_id) == "draft_ready"
        detail = client.get(f"/api/admin/imports/{task_id}", headers=headers).json()
        assert detail["status"] == "draft_ready", detail
        assert detail["meta"]["model"] == "fake-model"
        drafts = detail["drafts"]
        kinds = {d["kind"] for d in drafts}
        assert kinds == {"knowledge", "attraction", "performance"}
        # 只生成草稿：没有自动写入知识块/景点/场次
        with session() as conn:
            assert conn.execute("SELECT COUNT(*) FROM knowledge_chunk WHERE area_id=?",
                                (area_id,)).fetchone()[0] == 0
            assert conn.execute("SELECT COUNT(*) FROM attraction WHERE area_id=? AND name IN ('测试大佛','测试禅街')",
                                (area_id,)).fetchone()[0] == 0
        # 重复知识块已归一化去重；缺失字段/非法时间/未知景点被标出
        knowledge = [d for d in drafts if d["kind"] == "knowledge"]
        assert len([d for d in knowledge if d["content"]]) == 1
        missing_content = next(d for d in knowledge if not d["content"])
        assert any(i["code"] == "missing_content" and i["level"] == "error"
                   for i in missing_content["issues"])
        nameless = next(d for d in drafts
                        if d["kind"] == "attraction" and not d["fields"].get("name"))
        assert any(i["code"] == "missing_name" for i in nameless["issues"])
        performances = [d for d in drafts if d["kind"] == "performance"]
        assert any(any(i["code"] == "bad_show_time" for i in d["issues"]) for d in performances)
        assert any(any(i["code"] == "unknown_attraction" for i in d["issues"]) for d in performances)

        # 有错误草稿时发布被拒，且不产生任何写入
        blocked = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert blocked.status_code == 422 and "错误" in blocked.json()["detail"]
        with session() as conn:
            assert conn.execute("SELECT COUNT(*) FROM knowledge_doc WHERE area_id=?",
                                (area_id,)).fetchone()[0] == 0

        # 逐条修正：丢弃问题草稿、补全缺失名称、改掉非法时间
        assert client.post(f"/api/admin/drafts/{missing_content['id']}/discard",
                           headers=headers).json()["status"] == "discarded"
        bad_time = next(d for d in performances
                        if any(i["code"] == "bad_show_time" for i in d["issues"]))
        fixed = client.patch(f"/api/admin/drafts/{bad_time['id']}", headers=headers,
                             json={"fields": {"show_time": "11:00"}})
        assert fixed.status_code == 200, fixed.text
        assert not any(i["level"] == "error" for i in fixed.json()["issues"])
        unknown = next(d for d in performances
                       if any(i["code"] == "unknown_attraction" for i in d["issues"]))
        assert client.post(f"/api/admin/drafts/{unknown['id']}/discard",
                           headers=headers).json()["status"] == "discarded"
        patched = client.patch(f"/api/admin/drafts/{nameless['id']}", headers=headers,
                               json={"fields": {"name": "补全景点", "location": "服务区"}})
        assert patched.status_code == 200, patched.text
        assert patched.json()["title"] == "补全景点"

        published = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert published.status_code == 200, published.text
        summary = published.json()
        assert summary["knowledge_chunks"] == 1
        assert summary["attractions_created"] == 3  # 测试大佛 / 测试禅街 / 补全景点
        assert summary["performances"] >= 2  # 10:00、11:00 及从 performance_info 拆出的场次
        assert summary["task"]["status"] == "published"

        with session() as conn:
            doc = conn.execute("SELECT * FROM knowledge_doc WHERE id=?",
                               (summary["task"]["knowledge_doc_id"],)).fetchone()
            assert doc["status"] == "approved" and doc["chunking_version"] == f"import-{task_id}"
            chunks = rows(conn, "SELECT * FROM knowledge_chunk WHERE doc_id=?", (doc["id"],))
            assert len(chunks) == 1 and chunks[0]["status"] == "approved"
            assert chunks[0]["vector"] is not None and chunks[0]["embed_model"]
            assert chunks[0]["attraction_id"]
            attr = conn.execute("SELECT * FROM attraction WHERE area_id=? AND name='测试大佛'",
                                (area_id,)).fetchone()
            assert attr and attr["detail"].startswith("高约八十八米")
            perf = rows(conn, "SELECT show_time FROM performance WHERE attraction_id=?",
                        (attr["id"],))
            assert "10:00" in {item["show_time"] for item in perf}
            # 每条已发布草稿记录发布时间与发布人
            state = rows(conn, "SELECT status, published_at, published_by FROM import_draft WHERE task_id=? AND status='published'",
                         (task_id,))
            assert state and all(item["published_at"] and item["published_by"] == "admin" for item in state)

        # 发布后游客检索能命中新知识块，路线也能包含新景点
        search = client.post("/api/public/search", json={"area_id": area_id, "q": "测试大佛有多高"})
        assert search.status_code == 200
        assert any("测试大佛位于景区中心" in hit["content"] for hit in search.json()["hits"])
        routes = client.post("/api/public/routes/recommend",
                             json={"area_id": area_id, "duration_min": 480, "pace": "packed"})
        assert routes.status_code == 201
        all_stops = {stop["attraction_id"] for route in routes.json()["routes"] for stop in route["stops"]}
        assert any(item.startswith("att-") for item in all_stops)

        # 幂等：再次发布不重复写入
        again = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert again.status_code == 200 and again.json()["already_published"] is True
        with session() as conn:
            assert conn.execute("SELECT COUNT(*) FROM knowledge_chunk WHERE area_id=?",
                                (area_id,)).fetchone()[0] == 1
            assert conn.execute("SELECT COUNT(*) FROM attraction WHERE area_id=? AND name='测试大佛'",
                                (area_id,)).fetchone()[0] == 1


def test_import_split_merge_discard_restore_and_retry(monkeypatch):
    payload = {
        "doc_title": "拆分测试",
        "doc_type": "long_doc",
        "knowledge_chunks": [
            {"title": "长知识块", "content": "第一段讲解内容。第二段讲解内容。第三段讲解内容。",
             "attraction_name": ""},
        ],
        "attractions": [],
        "performances": [],
    }
    _fake_llm(monkeypatch, payload)
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        task_id = _upload(client, headers, area_id, "split.md",
                          b"# split\n\nFirst part. Second part.").json()["id"]
        imports.process_task(task_id)
        detail = client.get(f"/api/admin/imports/{task_id}", headers=headers).json()
        draft = detail["drafts"][0]
        assert draft["kind"] == "knowledge" and draft["status"] == "pending"

        split = client.post(f"/api/admin/drafts/{draft['id']}/split", headers=headers,
                            json={"at": draft["content"].index("第二段")})
        assert split.status_code == 200, split.text
        first = split.json()["draft"]
        second = split.json()["created"]
        assert first["content"].endswith("第一段讲解内容。")
        assert second["content"].startswith("第二段讲解内容。")
        assert second["seq"] > first["seq"]

        edited = client.patch(f"/api/admin/drafts/{second['id']}", headers=headers,
                              json={"title": "续块", "content": "修改后的第二段。"})
        assert edited.status_code == 200 and edited.json()["content"] == "修改后的第二段。"

        merged = client.post("/api/admin/drafts/merge", headers=headers,
                             json={"draft_ids": [first["id"], second["id"]], "title": "合并块"})
        assert merged.status_code == 200, merged.text
        assert merged.json()["title"] == "合并块"
        assert "修改后的第二段。" in merged.json()["content"]
        assert len(client.get(f"/api/admin/imports/{task_id}/drafts", headers=headers).json()["items"]) == 1

        discarded = client.post(f"/api/admin/drafts/{merged.json()['id']}/discard", headers=headers)
        assert discarded.json()["status"] == "discarded"
        none = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert none.status_code == 422
        restored = client.post(f"/api/admin/drafts/{merged.json()['id']}/restore", headers=headers)
        assert restored.json()["status"] == "pending"
        ok = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert ok.status_code == 200 and ok.json()["knowledge_chunks"] == 1

        # 失败任务：LLM 未配置 → 可读原因；配置后重试成功
        monkeypatch.setattr(llm, "is_configured", lambda: False)
        failed_task = _upload(client, headers, area_id, "retry.txt",
                              "重试测试的正文内容。".encode("utf-8")).json()["id"]
        imports.process_task(failed_task)
        failed = client.get(f"/api/admin/imports/{failed_task}", headers=headers).json()
        assert failed["status"] == "failed" and "未配置大模型" in failed["error"]

        retried = client.post(f"/api/admin/imports/{failed_task}/retry", headers=headers)
        assert retried.status_code == 200 and retried.json()["status"] == "queued"
        _fake_llm(monkeypatch, payload)
        imports.process_task(failed_task)
        ready = client.get(f"/api/admin/imports/{failed_task}", headers=headers).json()
        assert ready["status"] == "draft_ready" and ready["drafts"]


def test_import_publish_failure_rolls_back_whole_transaction(monkeypatch):
    payload = {
        "doc_title": "回滚测试",
        "doc_type": "long_doc",
        "knowledge_chunks": [{"title": "回滚知识块", "content": "回滚测试正文内容。",
                              "attraction_name": ""}],
        "attractions": [{"name": "冲突景点", "location": "某处", "core_function": "测试"}],
        "performances": [],
    }
    _fake_llm(monkeypatch, payload)
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        task_id = _upload(client, headers, area_id, "rollback.txt",
                          "回滚测试正文内容。".encode("utf-8")).json()["id"]
        imports.process_task(task_id)
        # 制造景点编号冲突：另一景区已有同编号记录，发布到第二半时失败
        conflict_id = "att-" + hashlib.md5(f"{area_id}|冲突景点".encode("utf-8")).hexdigest()[:10]
        with session() as conn:
            other_area = "rollback_other_" + uuid.uuid4().hex[:6]
            conn.execute("INSERT INTO scenic_area (id, name) VALUES (?, ?)",
                         (other_area, "另一景区-" + other_area))
            conn.execute(
                """INSERT INTO attraction (id, area_id, name, sort_order)
                   VALUES (?, ?, '占位景点', 0)""", (conflict_id, other_area))

        failed = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert failed.status_code == 422 and "冲突" in failed.json()["detail"]
        with session() as conn:
            assert conn.execute("SELECT COUNT(*) FROM knowledge_doc WHERE area_id=?",
                                (area_id,)).fetchone()[0] == 0
            assert conn.execute("SELECT COUNT(*) FROM knowledge_chunk WHERE area_id=?",
                                (area_id,)).fetchone()[0] == 0
            assert conn.execute("SELECT COUNT(*) FROM attraction WHERE area_id=?",
                                (area_id,)).fetchone()[0] == 0
            pending = conn.execute(
                "SELECT COUNT(*) FROM import_draft WHERE task_id=? AND status='pending'",
                (task_id,)).fetchone()[0]
            assert pending == 2
            task = conn.execute("SELECT status FROM import_task WHERE id=?", (task_id,)).fetchone()
            assert task["status"] == "draft_ready"

        # 改掉冲突名称后可正常发布
        drafts = client.get(f"/api/admin/imports/{task_id}/drafts", headers=headers).json()["items"]
        attraction_draft = next(d for d in drafts if d["kind"] == "attraction")
        renamed = client.patch(f"/api/admin/drafts/{attraction_draft['id']}", headers=headers,
                               json={"fields": {"name": "无冲突景点"}})
        assert renamed.status_code == 200
        ok = client.post(f"/api/admin/imports/{task_id}/publish", headers=headers, json={})
        assert ok.status_code == 200, ok.text
        assert ok.json()["knowledge_chunks"] == 1 and ok.json()["attractions_created"] == 1
