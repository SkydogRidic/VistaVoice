# -*- coding: utf-8 -*-
"""TTS Provider 抽象：把“用哪家语音合成”从声线库与路由里解耦。

当前实现两家：
- local_f5：本机 F5-TTS worker，仅用于本机测试/调试；
- doubao：豆包语音，用于对外与手动验证。

密钥、接口地址等仍由 services/voice.py 从服务端配置读取，本模块不接触任何客户端。
"""
from __future__ import annotations

from typing import Any


class TTSProvider:
    key = ""
    label = ""
    usage = ""
    usage_label = ""

    def available(self) -> bool:  # pragma: no cover - 子类实现
        raise NotImplementedError

    def synthesize(self, text: str, voice: dict, speed: float = 1.0,
                   fmt: str = "mp3") -> tuple[bytes, str]:  # pragma: no cover - 子类实现
        raise NotImplementedError

    def describe(self) -> dict:
        return {"key": self.key, "label": self.label, "usage": self.usage,
                "usage_label": self.usage_label, "available": self.available()}


class LocalF5Provider(TTSProvider):
    key = "local_f5"
    label = "F5-TTS 本机 worker"
    usage = "test"
    usage_label = "本机测试"

    def available(self) -> bool:
        from app.services import voice
        return bool(voice.local_tts_status().get("available"))

    def synthesize(self, text: str, voice_row: dict, speed: float = 1.0,
                   fmt: str = "mp3") -> tuple[bytes, str]:
        from app.services import voice
        return voice._synthesize_local(text, voice_row, speed=speed)


class DoubaoProvider(TTSProvider):
    key = "doubao"
    label = "豆包语音"
    usage = "production"
    usage_label = "对外/手动验证"

    def available(self) -> bool:
        from app.services import voice
        return voice.auth_mode() != "none"

    def synthesize(self, text: str, voice_row: dict, speed: float = 1.0,
                   fmt: str = "mp3") -> tuple[bytes, str]:
        from app.services import voice
        return voice._synthesize_remote(text, voice_row, speed=speed, fmt=fmt)


_PROVIDERS: dict[str, TTSProvider] = {
    LocalF5Provider.key: LocalF5Provider(),
    DoubaoProvider.key: DoubaoProvider(),
}


def provider_for(voice: dict) -> TTSProvider:
    """按声线档案的 provider 选择实现；未知 provider 回退豆包（旧数据兼容）。"""
    key = str(voice.get("provider") or "doubao")
    return _PROVIDERS.get(key, _PROVIDERS[DoubaoProvider.key])


def get_provider(key: str) -> TTSProvider | None:
    return _PROVIDERS.get(key)


def list_providers() -> list[dict]:
    return [provider.describe() for provider in _PROVIDERS.values()]


def profile(voice: dict) -> dict[str, Any]:
    provider = provider_for(voice)
    return {"provider": provider.key, "label": provider.label,
            "usage": provider.usage, "usage_label": provider.usage_label}
