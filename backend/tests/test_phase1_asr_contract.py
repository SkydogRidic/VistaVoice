# -*- coding: utf-8 -*-
"""第一阶段冻结的音频上传契约：20MB 与 30 秒上限在模型加载前校验。"""
from __future__ import annotations

import io
import wave

import pytest

from app.services import asr


def _silence(seconds: int, rate: int = 8000) -> bytes:
    data = io.BytesIO()
    with wave.open(data, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(rate)
        handle.writeframes(b"\x00\x00" * rate * seconds)
    return data.getvalue()


def test_asr_rejects_over_30_seconds_before_loading_model(monkeypatch):
    def fail_model():
        raise AssertionError("超限音频不应加载模型")

    monkeypatch.setattr(asr, "_get_model", fail_model)
    with pytest.raises(ValueError, match="30 秒"):
        asr.transcribe(_silence(31), "too-long.wav")


def test_asr_rejects_over_20mb_before_loading_model(monkeypatch):
    monkeypatch.setattr(asr, "_get_model", lambda: (_ for _ in ()).throw(AssertionError("不该加载")))
    with pytest.raises(ValueError, match="20MB"):
        asr.transcribe(b"x" * (20 * 1024 * 1024 + 1), "too-big.webm")
