# -*- coding: utf-8 -*-
"""第一阶段：游客账号隔离、令牌生命周期、匿名试聊额度与管理端游客账号管理。"""
from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from app.db import session
from app.main import app
from app.services import trial


def _admin_headers(client: TestClient) -> dict:
    response = client.post("/api/admin/login", json={"username": "admin", "password": "admin"})
    assert response.status_code == 200, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def _register(client: TestClient, **overrides) -> dict:
    payload = {
        "username": "guest_" + uuid.uuid4().hex[:10],
        "password": "guestpass123",
    }
    payload.update(overrides)
    response = client.post("/api/auth/guest/register", json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _auth(bundle: dict) -> dict:
    return {"Authorization": "Bearer " + bundle["access_token"]}


@pytest.fixture(autouse=True)
def _reset_trial_setting():
    def clear():
        with session() as conn:
            conn.execute("DELETE FROM system_setting WHERE key=?", (trial.SETTING_KEY,))
            conn.execute("DELETE FROM trial_usage WHERE device_id IN ('device-a','device-b','concurrent')")
    clear()
    yield
    clear()


def _area(client: TestClient, headers: dict) -> str:
    existing = client.get("/api/public/areas")
    for area in existing.json():
        if area["id"] == "lingshan":
            return "lingshan"
    response = client.post("/api/admin/areas", headers=headers,
                           json={"name": "试聊额度景区-" + uuid.uuid4().hex[:6]})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_guest_register_login_refresh_logout_lifecycle():
    with TestClient(app) as client:
        username = "Guest_" + uuid.uuid4().hex[:8]
        email = f"Guest-{uuid.uuid4().hex[:8]}@Example.COM"
        bundle = _register(client, username=username, email=email)
        assert bundle["role"] == "visitor" and bundle["scope"] == "visitor"
        assert bundle["user"]["username"] == username
        assert bundle["user"]["email"] == email
        assert bundle["access_token"] and bundle["refresh_token"]

        # 用户名不区分大小写、邮箱不区分大小写登录
        by_name = client.post("/api/auth/guest/login",
                              json={"account": username.lower(), "password": "guestpass123"})
        assert by_name.status_code == 200, by_name.text
        by_email = client.post("/api/auth/guest/login",
                               json={"account": email.lower(), "password": "guestpass123"})
        assert by_email.status_code == 200, by_email.text

        me = client.get("/api/auth/guest/me", headers=_auth(bundle))
        assert me.status_code == 200 and me.json()["username"] == username

        # 刷新令牌轮换后，旧刷新令牌不能重放
        refreshed = client.post("/api/auth/guest/refresh",
                                json={"refresh_token": bundle["refresh_token"]})
        assert refreshed.status_code == 200, refreshed.text
        new_bundle = refreshed.json()
        assert new_bundle["refresh_token"] != bundle["refresh_token"]
        replay = client.post("/api/auth/guest/refresh",
                             json={"refresh_token": bundle["refresh_token"]})
        assert replay.status_code == 401

        # 登出后访问令牌立即失效，刷新令牌一并撤销
        logout = client.post("/api/auth/guest/logout", headers=_auth(new_bundle))
        assert logout.status_code == 200 and logout.json()["logged_out"] is True
        assert client.get("/api/auth/guest/me", headers=_auth(new_bundle)).status_code == 401
        assert client.post("/api/auth/guest/refresh",
                           json={"refresh_token": new_bundle["refresh_token"]}).status_code == 401

        bad = client.post("/api/auth/guest/login",
                          json={"account": username, "password": "wrong-password"})
        assert bad.status_code == 401


def test_guest_register_with_email_only_and_duplicate_conflicts():
    with TestClient(app) as client:
        email = f"only-{uuid.uuid4().hex[:8]}@example.com"
        bundle = _register(client, username=None, email=email)
        assert bundle["user"]["username"] == email
        login = client.post("/api/auth/guest/login",
                            json={"account": email.upper(), "password": "guestpass123"})
        assert login.status_code == 200
        dup = client.post("/api/auth/guest/register",
                          json={"email": email.upper(), "password": "guestpass123"})
        assert dup.status_code == 409
        bad_email = client.post("/api/auth/guest/register",
                                json={"username": "bad_email_" + uuid.uuid4().hex[:6],
                                      "email": "not-an-email", "password": "guestpass123"})
        assert bad_email.status_code == 400


def test_admin_and_guest_tokens_are_isolated_and_voice_requires_guest_login():
    with TestClient(app) as client:
        admin = _admin_headers(client)
        bundle = _register(client)
        guest = _auth(bundle)

        # 游客令牌不能访问管理端接口
        assert client.get("/api/admin/areas", headers=guest).status_code == 401
        assert client.get("/api/admin/me", headers=guest).status_code == 401
        # 管理令牌不会被游客接口当作游客身份
        assert client.get("/api/auth/guest/me", headers=admin).status_code == 401
        assert client.post("/api/public/voice/audio", headers=admin, json={
            "area_id": "lingshan", "text": "你好"}).status_code == 401
        # 未登录不能发起语音识别 / 合成
        assert client.post("/api/public/asr/transcribe",
                           files={"file": ("a.webm", b"x", "audio/webm")}).status_code == 401
        assert client.post("/api/public/voice/audio",
                           json={"area_id": "lingshan", "text": "你好"}).status_code == 401
        assert client.post("/api/public/voice/preview",
                           json={"area_id": "lingshan", "text": "你好"}).status_code == 401
        # 管理端现有的管理能力仍然可用
        assert client.get("/api/admin/areas", headers=admin).status_code == 200


def test_admin_guest_account_search_disable_and_reset_password():
    with TestClient(app) as client:
        admin = _admin_headers(client)
        username = "manage_" + uuid.uuid4().hex[:8]
        bundle = _register(client, username=username, email=username + "@example.com")
        guest_id = bundle["user"]["id"]
        guest = _auth(bundle)

        listed = client.get("/api/admin/guest-users", headers=admin, params={"q": username})
        assert listed.status_code == 200
        assert listed.json()["total"] == 1
        assert listed.json()["items"][0]["id"] == guest_id

        disabled = client.patch(f"/api/admin/guest-users/{guest_id}", headers=admin,
                                json={"status": "disabled"})
        assert disabled.status_code == 200 and disabled.json()["status"] == "disabled"
        assert client.get("/api/auth/guest/me", headers=guest).status_code == 401
        assert client.post("/api/auth/guest/login", json={
            "account": username, "password": "guestpass123"}).status_code == 403

        enabled = client.patch(f"/api/admin/guest-users/{guest_id}", headers=admin,
                               json={"status": "active"})
        assert enabled.status_code == 200 and enabled.json()["status"] == "active"
        login = client.post("/api/auth/guest/login", json={
            "account": username, "password": "guestpass123"})
        assert login.status_code == 200

        reset = client.post(f"/api/admin/guest-users/{guest_id}/reset-password",
                            headers=admin, json={"password": "newpass12345"})
        assert reset.status_code == 200
        # 重置后旧的访问令牌与刷新令牌全部失效，只有新密码可登录
        assert client.get("/api/auth/guest/me", headers=_auth(login.json())).status_code == 401
        assert client.post("/api/auth/guest/login", json={
            "account": username, "password": "guestpass123"}).status_code == 401
        assert client.post("/api/auth/guest/login", json={
            "account": username, "password": "newpass12345"}).status_code == 200

        # 普通管理员角色可管理游客账号；非管理员角色不能
        assert client.get("/api/admin/guest-users", headers=_auth(bundle)).status_code == 401


def test_anonymous_trial_quota_consumption_admin_config_and_login_exemption():
    with TestClient(app) as client:
        admin = _admin_headers(client)
        area_id = _area(client, admin)
        assert client.patch("/api/admin/settings/trial", headers=admin,
                            json={"daily_limit": 3}).status_code == 200
        device_a = {"X-Device-Id": "device-a"}
        # 未登录前剩余 3 条
        initial = client.get("/api/public/trial/quota", headers=device_a).json()
        assert initial["logged_in"] is False and initial["remaining"] == 3
        for index in range(3):
            response = client.post("/api/public/ask", headers=device_a,
                                   json={"area_id": area_id, "q": f"匿名问题 {index}"})
            assert response.status_code == 200, response.text
            assert response.json()["trial_quota"]["remaining"] == 2 - index
        blocked = client.post("/api/public/ask", headers=device_a,
                              json={"area_id": area_id, "q": "第四条"})
        assert blocked.status_code == 429
        assert "登录" in blocked.json()["detail"]
        # 设备维度：换一台设备重新计算
        other_device = client.get("/api/public/trial/quota",
                                  headers={"X-Device-Id": "device-b"}).json()
        assert other_device["remaining"] == 3
        # 后台提高额度后，新请求立即生效
        assert client.patch("/api/admin/settings/trial", headers=admin,
                            json={"daily_limit": 5}).status_code == 200
        assert client.post("/api/public/ask", headers=device_a,
                           json={"area_id": area_id, "q": "第五条"}).status_code == 200
        assert client.post("/api/public/ask", headers=device_a,
                           json={"area_id": area_id, "q": "第六条"}).status_code == 200
        assert client.post("/api/public/ask", headers=device_a,
                           json={"area_id": area_id, "q": "第七条"}).status_code == 429
        # 登录用户不受匿名额度限制
        bundle = _register(client)
        for index in range(5):
            response = client.post("/api/public/ask", headers={
                **_auth(bundle), "X-Device-Id": "device-a"},
                json={"area_id": area_id, "q": f"登录问题 {index}"})
            assert response.status_code == 200, response.text
        quota = client.get("/api/public/trial/quota",
                           headers={**_auth(bundle), "X-Device-Id": "device-a"}).json()
        assert quota["logged_in"] is True and quota["limited"] is False


def test_anonymous_trial_quota_persists_across_app_restart():
    with TestClient(app) as first:
        admin = _admin_headers(first)
        area_id = _area(first, admin)
        first.patch("/api/admin/settings/trial", headers=admin, json={"daily_limit": 2})
        headers = {"X-Device-Id": "device-a"}
        assert first.post("/api/public/ask", headers=headers,
                          json={"area_id": area_id, "q": "重启前"}).status_code == 200
    with TestClient(app) as second:
        quota = second.get("/api/public/trial/quota", headers=headers).json()
        assert quota["used"] == 1 and quota["remaining"] == 1
        assert second.post("/api/public/ask", headers=headers,
                           json={"area_id": area_id, "q": "重启后"}).status_code == 200
        assert second.post("/api/public/ask", headers=headers,
                           json={"area_id": area_id, "q": "第三次"}).status_code == 429


def test_trial_concurrent_requests_do_not_overcount():
    with session() as conn:
        trial.set_daily_limit(conn, 5, actor="pytest")

    def worker(_: int) -> bool:
        with session() as conn:
            return bool(trial.consume(conn, "concurrent", "10.0.0.1")["allowed"])

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(worker, range(12)))
    assert sum(1 for item in results if item) == 5
    with session() as conn:
        found = conn.execute(
            "SELECT used FROM trial_usage WHERE device_id='concurrent' AND ip='10.0.0.1'"
        ).fetchone()
        assert int(found["used"]) == 5


def test_trial_quota_endpoint_rejects_non_admin_configuration_changes():
    with TestClient(app) as client:
        bundle = _register(client)
        assert client.get("/api/admin/settings/trial", headers=_auth(bundle)).status_code == 401
        admin = _admin_headers(client)
        current = client.get("/api/admin/settings/trial", headers=admin)
        assert current.status_code == 200 and current.json()["daily_limit"] == 100000
        assert client.patch("/api/admin/settings/trial", headers=admin,
                            json={"daily_limit": -1}).status_code == 422
