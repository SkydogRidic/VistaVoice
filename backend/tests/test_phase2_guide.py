# -*- coding: utf-8 -*-
"""第二阶段：景区背景/主题、素材目录、可用范围、我的导游、声线试听与账号历史。"""
from __future__ import annotations

import json
import uuid
from urllib.parse import quote

from fastapi.testclient import TestClient

from app.db import rows, session
from app.main import app
from app.services import chat, guide, tts_providers, voice


def _admin(client: TestClient) -> dict:
    response = client.post("/api/admin/login", json={"username": "admin", "password": "admin"})
    assert response.status_code == 200, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def _guest(client: TestClient) -> dict:
    response = client.post("/api/auth/guest/register", json={
        "username": "g_" + uuid.uuid4().hex[:10], "password": "guestpass123"})
    assert response.status_code == 201, response.text
    return response.json()


def _guest_headers(bundle: dict) -> dict:
    return {"Authorization": "Bearer " + bundle["access_token"]}


def _new_area(client: TestClient, headers: dict) -> str:
    response = client.post("/api/admin/areas", headers=headers,
                           json={"name": "二阶段景区-" + uuid.uuid4().hex[:8]})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _materials_ids(client: TestClient, headers: dict, area_id: str) -> dict:
    data = client.get(f"/api/admin/areas/{area_id}/materials", headers=headers).json()
    return {
        "avatar_ids": [item["id"] for item in data["avatars"] if item["selected"]],
        "voice_ids": [item["id"] for item in data["voices"] if item["selected"]],
        "persona_ids": [item["id"] for item in data["personas"] if item["selected"]],
    }


def _current_default(client: TestClient, headers: dict, area_id: str) -> dict:
    return client.get(f"/api/admin/areas/{area_id}/materials",
                      headers=headers).json()["default"]


def _add_voice(conn, provider: str = "doubao", status: str = "ready", enabled: int = 1) -> str:
    voice_id = "voice_test_" + uuid.uuid4().hex[:10]
    conn.execute(
        """INSERT INTO voice_profile (id, name, provider, speaker_id, status, enabled)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (voice_id, "测试声线-" + voice_id[-4:], provider, "S-" + voice_id, status, enabled))
    return voice_id


def _sse(response) -> list[tuple[str, dict]]:
    events = []
    event = None
    for line in response.text.splitlines():
        if line.startswith("event:"):
            event = line.split(":", 1)[1].strip()
        elif line.startswith("data:") and event:
            events.append((event, json.loads(line.split(":", 1)[1].strip())))
            event = None
    return events


def test_area_background_theme_and_public_scene():
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        patched = client.patch(f"/api/admin/areas/{area_id}", headers=headers,
                               json={"tag": "夜景", "theme_color": "#336699"})
        assert patched.status_code == 200, patched.text
        assert patched.json()["theme_color"] == "#336699"
        bad = client.patch(f"/api/admin/areas/{area_id}", headers=headers,
                           json={"theme_color": "red"})
        assert bad.status_code == 400

        png = b"\x89PNG\r\n\x1a\n" + b"fake-png-body"
        uploaded = client.post(f"/api/admin/areas/{area_id}/background", headers=headers,
                               files={"file": ("bg.png", png, "image/png")})
        assert uploaded.status_code == 200, uploaded.text
        url = uploaded.json()["background_url"]
        assert url.startswith("/media/areas/")
        media = client.get(url)
        assert media.status_code == 200 and media.content == png
        assert "max-age" in media.headers.get("cache-control", "")

        scenes = {item["id"]: item for item in client.get("/api/public/scenes").json()}
        assert scenes[area_id]["background_url"] == url
        assert scenes[area_id]["theme_color"] == "#336699"

        wrong = client.post(f"/api/admin/areas/{area_id}/background", headers=headers,
                            files={"file": ("bg.txt", b"not-an-image", "text/plain")})
        assert wrong.status_code == 422
        removed = client.delete(f"/api/admin/areas/{area_id}/background", headers=headers)
        assert removed.status_code == 200
        assert client.get(url).status_code == 404
        scenes = {item["id"]: item for item in client.get("/api/public/scenes").json()}
        assert scenes[area_id]["background_url"] == ""


def test_catalog_availability_defaults_and_validation():
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        options = client.get(f"/api/public/areas/{area_id}/guide-options").json()
        assert [item["id"] for item in options["avatars"]] == [
            "builtin://haru", "builtin://hiyori", "builtin://natori", "builtin://mark"]
        assert "guide-persona" in [item["id"] for item in options["personas"]]
        assert options["default"]["persona_id"] == "guide-persona"
        assert options["default"]["avatar"]["id"] == "builtin://haru"

        # 停用形象后游客端立刻不可见，默认组合自动换到下一个可用形象
        disabled = client.patch(
            f"/api/admin/avatar-catalog/{quote('builtin://haru', safe='')}",
            headers=headers, json={"enabled": False, "name": "Haru 改"})
        assert disabled.status_code == 200, disabled.text
        try:
            options = client.get(f"/api/public/areas/{area_id}/guide-options").json()
            assert "builtin://haru" not in [item["id"] for item in options["avatars"]]
            assert options["default"]["avatar_id"] == "builtin://hiyori"
            catalog = client.get("/api/admin/avatar-catalog", headers=headers).json()["items"]
            haru = next(item for item in catalog if item["id"] == "builtin://haru")
            assert haru["name"] == "Haru 改" and haru["enabled"] is False
        finally:
            client.patch(f"/api/admin/avatar-catalog/{quote('builtin://haru', safe='')}",
                         headers=headers, json={"enabled": True, "name": "Haru"})

        # 非法默认组合（默认形象未勾选）保存失败
        ids = _materials_ids(client, headers, area_id)
        current_default = _current_default(client, headers, area_id)
        default_voice = current_default["voice_id"]
        payload = {**ids, "avatar_ids": ["builtin://hiyori"],
                   "default": {"avatar_id": "builtin://haru", "voice_id": default_voice,
                               "persona_id": "guide-persona"}}
        rejected = client.put(f"/api/admin/areas/{area_id}/materials", headers=headers, json=payload)
        assert rejected.status_code == 422 and "形象" in rejected.json()["detail"]
        assert client.get(f"/api/admin/areas/{area_id}/materials",
                          headers=headers).json()["default"]["avatar_id"] == current_default["avatar_id"]

        valid = {**ids, "avatar_ids": ["builtin://hiyori", "builtin://mark"],
                 "persona_ids": ["guide-persona", "persona-scholar"],
                 "default": {"avatar_id": "builtin://mark", "voice_id": default_voice,
                             "persona_id": "persona-scholar"}}
        saved = client.put(f"/api/admin/areas/{area_id}/materials", headers=headers, json=valid)
        assert saved.status_code == 200, saved.text
        options = client.get(f"/api/public/areas/{area_id}/guide-options").json()
        assert [item["id"] for item in options["avatars"]] == [
            "builtin://hiyori", "builtin://mark"]
        assert options["default"]["persona_id"] == "persona-scholar"
        assert options["default"]["avatar_id"] == "builtin://mark"


def test_persona_crud_and_chat_uses_selected_persona(monkeypatch):
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        created = client.post("/api/admin/personas", headers=headers, json={
            "name": "测试性格", "description": "只用于测试", "tags": "测试,性格",
            "system_prompt": "你是{area}的测试性格导游，说话像谜语人。"})
        assert created.status_code == 201, created.text
        persona_id = created.json()["id"]
        try:
            ids = _materials_ids(client, headers, area_id)
            default_voice = _current_default(client, headers, area_id)["voice_id"]
            ids["persona_ids"].append(persona_id)
            saved = client.put(f"/api/admin/areas/{area_id}/materials", headers=headers, json={
                **ids, "default": {"avatar_id": "builtin://haru", "voice_id": default_voice,
                                   "persona_id": persona_id}})
            assert saved.status_code == 200, saved.text

            captured = {}

            def fake_stream(question, history, search, area_name="", settings=None,
                            skill_prompt=None, persona_prompt=None):
                captured["prompt"] = persona_prompt
                yield "delta", "测试回答"
                yield "done", "fake-model"

            monkeypatch.setattr(chat, "stream_chat", fake_stream)
            events = _sse(client.post("/api/public/ask/stream", json={
                "area_id": area_id, "q": "你好", "persona_id": persona_id}))
            assert events[-1][0] == "done" and events[-1][1]["answer"] == "测试回答"
            assert "测试性格导游" in captured["prompt"]
            assert "全局讲解与安全规则" in captured["prompt"]
            assert "景区资料" in captured["prompt"]

            # 请求携带别的景区不可用性格 -> 422
            bad = client.post("/api/public/ask/stream", json={
                "area_id": area_id, "q": "你好", "persona_id": "not-exist"})
            assert bad.status_code == 422

            # 预置性格不可删除，但可以停用；非预置可删除且默认组合同步修复
            preset = client.delete("/api/admin/personas/guide-persona", headers=headers)
            assert preset.status_code == 409
            deleted = client.delete(f"/api/admin/personas/{persona_id}", headers=headers)
            assert deleted.status_code == 200
            materials = client.get(f"/api/admin/areas/{area_id}/materials", headers=headers).json()
            assert materials["default"]["persona_id"] != persona_id
            assert persona_id not in [item["id"] for item in materials["personas"]]
            assert not any(item["id"] == persona_id for item in
                           client.get(f"/api/public/areas/{area_id}/guide-options").json()["personas"])
        finally:
            client.delete(f"/api/admin/personas/{persona_id}", headers=headers)


def test_guest_guide_config_login_sync_and_invalid_combinations():
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        guest = _guest(client)
        auth = _guest_headers(guest)
        anon = client.get(f"/api/public/areas/{area_id}/guide-config").json()
        assert anon["source"] == "default" and anon["saved"] is False
        default_voice = anon["voice_id"]
        # 未登录不能写入服务器
        blocked = client.put(f"/api/public/areas/{area_id}/guide-config", json={
            "avatar_id": "builtin://mark", "voice_id": default_voice,
            "persona_id": "persona-lively"})
        assert blocked.status_code == 401

        saved = client.put(f"/api/public/areas/{area_id}/guide-config", headers=auth, json={
            "avatar_id": "builtin://mark", "voice_id": default_voice,
            "persona_id": "persona-lively"})
        assert saved.status_code == 200, saved.text
        assert saved.json()["source"] == "account" and saved.json()["saved"] is True
        again = client.get(f"/api/public/areas/{area_id}/guide-config", headers=auth).json()
        assert (again["avatar_id"], again["persona_id"]) == ("builtin://mark", "persona-lively")

        # 换设备（新令牌）登录同一账号仍拿到同一配置
        login = client.post("/api/auth/guest/login",
                            json={"account": guest["user"]["username"], "password": "guestpass123"})
        assert login.status_code == 200
        other_device = client.get(f"/api/public/areas/{area_id}/guide-config",
                                  headers=_guest_headers(login.json())).json()
        assert other_device["avatar_id"] == "builtin://mark"
        assert other_device["persona_id"] == "persona-lively"

        invalid = client.put(f"/api/public/areas/{area_id}/guide-config", headers=auth, json={
            "avatar_id": "builtin://haru", "voice_id": default_voice,
            "persona_id": "not-exist"})
        assert invalid.status_code == 422

        # 管理端把已保存的形象停用后，游客配置自动降级为合法默认
        client.patch(f"/api/admin/avatar-catalog/{quote('builtin://mark', safe='')}",
                     headers=headers, json={"enabled": False})
        try:
            fallback = client.get(f"/api/public/areas/{area_id}/guide-config",
                                  headers=auth).json()
            assert fallback["avatar_id"] == "builtin://haru"
            assert fallback["source"] == "account"
        finally:
            client.patch(f"/api/admin/avatar-catalog/{quote('builtin://mark', safe='')}",
                         headers=headers, json={"enabled": True})


def test_voice_catalog_usage_toggle_sample_and_provider(monkeypatch):
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        with session() as conn:
            doubao = _add_voice(conn, "doubao")
            local = _add_voice(conn, "local_f5")
        ids = _materials_ids(client, headers, area_id)
        ids["voice_ids"] = [doubao, local]
        saved = client.put(f"/api/admin/areas/{area_id}/materials", headers=headers, json={
            **ids, "default": {"avatar_id": "builtin://haru", "voice_id": doubao,
                               "persona_id": "guide-persona"}})
        assert saved.status_code == 200, saved.text
        options = client.get(f"/api/public/areas/{area_id}/guide-options").json()
        voices = {item["id"]: item for item in options["voices"]}
        assert voices[doubao]["usage"] == "production"
        assert voices[local]["usage"] == "test" and voices[local]["usage_label"] == "本机测试"
        assert "sample_file" not in voices[doubao]

        # 停用声线后游客目录不可见，默认组合改用另一条
        disabled = client.patch(f"/api/admin/voices/{doubao}", headers=headers,
                                json={"enabled": False})
        assert disabled.status_code == 200 and disabled.json()["enabled"] is False
        options = client.get(f"/api/public/areas/{area_id}/guide-options").json()
        assert doubao not in [item["id"] for item in options["voices"]]
        assert options["default"]["voice_id"] == local
        # 把停用声线加入景区范围会被拒绝
        bad = client.put(f"/api/admin/areas/{area_id}/materials", headers=headers, json={
            **ids, "default": {"avatar_id": "builtin://haru", "voice_id": local,
                               "persona_id": "guide-persona"}})
        assert bad.status_code == 422

        # 声线试听：必须登录，返回真实音频字节；不可用声线被拒绝
        guest = _guest(client)
        auth = _guest_headers(guest)
        assert client.post("/api/public/voice/sample", json={
            "area_id": area_id, "voice_id": local}).status_code == 401
        original_synthesize = voice.synthesize
        monkeypatch.setattr(voice, "synthesize",
                            lambda text, row, **kwargs: (b"RIFFfake", "audio/wav"))
        sample = client.post("/api/public/voice/sample", headers=auth, json={
            "area_id": area_id, "voice_id": local, "text": "你好"})
        assert sample.status_code == 200 and sample.content == b"RIFFfake"
        assert sample.headers["content-type"].startswith("audio/wav")
        blocked = client.post("/api/public/voice/sample", headers=auth, json={
            "area_id": area_id, "voice_id": doubao})
        assert blocked.status_code == 422
        monkeypatch.setattr(voice, "synthesize", original_synthesize)

    # Provider 抽象：按 provider 分发，且不清空密钥边界
    monkeypatch.setattr(voice, "_synthesize_remote", lambda *a, **k: (b"mp3", "audio/mpeg"))
    monkeypatch.setattr(voice, "_synthesize_local", lambda *a, **k: (b"wav", "audio/wav"))
    assert voice.synthesize("你好", {"provider": "doubao", "status": "ready"}) == (
        b"mp3", "audio/mpeg")
    assert voice.synthesize("你好", {"provider": "local_f5", "status": "ready"}) == (
        b"wav", "audio/wav")
    assert tts_providers.provider_for({"provider": "local_f5"}).key == "local_f5"
    assert tts_providers.provider_for({"provider": "unknown"}).key == "doubao"
    assert {item["key"] for item in tts_providers.list_providers()} == {"local_f5", "doubao"}


def test_chat_history_is_account_scoped_and_anonymous_not_merged(monkeypatch):
    def fake_stream(question, history, search, area_name="", settings=None,
                    skill_prompt=None, persona_prompt=None):
        yield "delta", "历史回答：" + question
        yield "done", "fake-model"

    monkeypatch.setattr(chat, "stream_chat", fake_stream)
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        guest = _guest(client)
        auth = _guest_headers(guest)
        session_id = "sess_" + uuid.uuid4().hex[:12]
        anon_session = "anon_" + uuid.uuid4().hex[:12]
        first = _sse(client.post("/api/public/ask/stream", headers=auth, json={
            "area_id": area_id, "q": "第一问", "session_id": session_id}))
        assert first[-1][0] == "done"
        second = _sse(client.post("/api/public/ask/stream", headers=auth, json={
            "area_id": area_id, "q": "第二问", "session_id": session_id}))
        assert second[-1][0] == "done"
        _sse(client.post("/api/public/ask/stream", json={
            "area_id": area_id, "q": "匿名问题", "session_id": anon_session}))

        history = client.get("/api/public/chat/history", headers=auth).json()["items"]
        item = next(row for row in history if row["session_id"] == session_id)
        assert item["turns"] == 2 and item["area_id"] == area_id
        assert item["last_question"] == "第二问"
        assert not any(row["session_id"] == anon_session for row in history)

        turns = client.get(f"/api/public/chat/history/{session_id}",
                           headers=auth, params={"area_id": area_id}).json()["turns"]
        assert [turn["question"] for turn in turns] == ["第一问", "第二问"]
        assert turns[0]["answer"].startswith("历史回答：")
        assert turns[0]["citations"] == []

        other = _guest(client)
        assert client.get("/api/public/chat/history", headers=_guest_headers(other)).json()[
            "items"] == []
        assert client.get(f"/api/public/chat/history/{session_id}", headers=_guest_headers(other),
                          params={"area_id": area_id}).status_code == 404
        assert client.get("/api/public/chat/history",
                          params={"area_id": area_id}).status_code == 401
        # 旧的匿名会话接口不会返回登录账号的聊天
        assert client.get(f"/api/public/sessions/{session_id}",
                          params={"area_id": area_id}).json()["turns"] == []

        deleted = client.delete(f"/api/public/chat/history/{session_id}", headers=auth,
                                params={"area_id": area_id})
        assert deleted.status_code == 200 and deleted.json()["deleted"] == 2
        assert client.get(f"/api/public/chat/history/{session_id}", headers=auth,
                          params={"area_id": area_id}).status_code == 404


def test_public_options_do_not_leak_voice_secrets():
    with TestClient(app) as client:
        headers = _admin(client)
        area_id = _new_area(client, headers)
        ids = _materials_ids(client, headers, area_id)
        with session() as conn:
            voice_id = _add_voice(conn)
            ids["voice_ids"].append(voice_id)
            conn.execute(
                "INSERT INTO area_material (area_id, kind, material_id, enabled, sort_order) "
                "VALUES (?, 'voice', ?, 1, 1)", (area_id, voice_id))
        response = client.get(f"/api/public/areas/{area_id}/guide-options")
        assert response.status_code == 200
        assert voice_id in response.text
        assert "sample_file" not in response.text and "api_key" not in response.text
        with session() as conn:
            assert rows(conn, "SELECT id FROM voice_profile WHERE id=?", (voice_id,))
