# -*- coding: utf-8 -*-
"""本机 faster-whisper 录音转写。

模型懒加载；找不到模型/依赖时给出可读状态，问答和数字人仍正常。默认先查配置与
环境变量，再查 backend/models/faster-whisper-large-v3。音频只在进程内解码，不上传云端。
"""
from __future__ import annotations

import io
import logging
import os
import threading
import time
from pathlib import Path

from app.config import BASE_DIR, get_config

logger = logging.getLogger(__name__)
_lock = threading.Lock()
_model = None
_model_path = ""
_load_error = ""

_DEFAULT_CANDIDATES = (
    BASE_DIR / "models" / "faster-whisper-large-v3",
)

# 第三阶段契约：接受 WAV / WebM / OGG / MP4 / M4A / MP3；按文件头识别，不信任扩展名。
ALLOWED_FORMATS = ("wav", "webm", "ogg", "mp4", "m4a", "mp3")
FORMAT_LABELS = {
    "wav": "WAV", "webm": "WebM", "ogg": "OGG", "mp4": "MP4", "m4a": "M4A", "mp3": "MP3",
}
MAX_BYTES = 20 * 1024 * 1024


def _cfg(name: str, default=None):
    section = getattr(get_config(), "asr", None)
    return getattr(section, name, default)


def _resolve_model_path() -> Path | None:
    configured = os.getenv("XJ_ASR_MODEL_PATH", "").strip() or str(_cfg("model_path", "") or "").strip()
    candidates = [Path(configured)] if configured else list(_DEFAULT_CANDIDATES)
    for candidate in candidates:
        try:
            if candidate.is_dir() and (candidate / "model.bin").is_file():
                return candidate
        except OSError:
            continue
    return None


def status() -> dict:
    path = _resolve_model_path()
    return {
        "provider": "faster-whisper",
        "enabled": bool(_cfg("enabled", True)),
        "model": "faster-whisper-large-v3",
        "model_path": str(path) if path else "",
        "available": bool(path) and bool(_cfg("enabled", True)),
        "loaded": _model is not None,
        "error": _load_error,
        "formats": list(ALLOWED_FORMATS),
        "max_bytes": MAX_BYTES,
        "max_duration_sec": float(_cfg("max_duration_sec", 30) or 30),
        "message": (
            "已加载本机转写模型" if _model is not None
            else "已找到模型，首次识别时加载" if path else "未找到 faster-whisper 模型；请安装或配置模型路径"
        ),
    }


def _get_model():
    global _model, _model_path, _load_error
    if not _cfg("enabled", True):
        raise RuntimeError("本机语音识别未启用")
    with _lock:
        if _model is not None:
            return _model
        path = _resolve_model_path()
        if path is None:
            raise RuntimeError("未找到 faster-whisper 模型，请把模型放到 backend/models/faster-whisper-large-v3 或设置 XJ_ASR_MODEL_PATH")
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError("未安装 faster-whisper，请执行 pip install -r requirements.txt") from exc
        started = time.perf_counter()
        try:
            _model = WhisperModel(
                str(path), device=str(_cfg("device", "cpu") or "cpu"),
                compute_type=str(_cfg("compute_type", "int8") or "int8"),
                cpu_threads=int(_cfg("cpu_threads", 4) or 4),
                download_root=str(BASE_DIR / "models"),
            )
        except Exception as exc:  # noqa: BLE001 模型加载失败要有可读信息
            _load_error = str(exc)[:500]
            logger.warning("加载 faster-whisper 失败：%s", exc)
            raise RuntimeError("加载本机语音识别模型失败：" + _load_error) from exc
        _model_path = str(path)
        _load_error = ""
        logger.info("faster-whisper 模型加载完成：%s，%.1fs", path, time.perf_counter() - started)
        return _model


def warmup() -> None:
    try:
        _get_model()
    except Exception as exc:  # noqa: BLE001 后台预热失败不能影响服务
        logger.info("faster-whisper 预热未完成：%s", exc)


def sniff_format(data: bytes) -> str:
    """按魔数识别音频格式；识别不了返回空串。"""
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if data[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    if data[:4] == b"OggS":
        return "ogg"
    if len(data) >= 12 and data[4:8] == b"ftyp":
        brand = data[8:12]
        return "m4a" if brand in (b"M4A ", b"M4B ", b"M4P ") else "mp4"
    if data[:3] == b"ID3" or (len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0):
        return "mp3"
    # 少数浏览器录出的 WebM 前导字节略有差异，再认一次 EBML 文档类型
    if b"webm" in data[:64].lower():
        return "webm"
    return ""


def validate_audio(data: bytes, filename: str = "") -> str:
    """校验音频：非空、大小、格式（魔数）。返回识别出的格式名；不合法抛 ValueError。"""
    if not data:
        raise ValueError("录音为空")
    if len(data) > MAX_BYTES:
        raise ValueError("录音超过 20MB 上限")
    fmt = sniff_format(data)
    if not fmt:
        raise ValueError("不支持的音频格式，请上传 WAV / WebM / M4A / MP4 / OGG / MP3 录音")
    return fmt


def transcribe(data: bytes, filename: str = "speech.webm") -> dict:
    """把浏览器上传的音频转成中文文本；返回 text 与耗时。"""
    fmt = validate_audio(data, filename)
    limit = float(_cfg("max_duration_sec", 30) or 0)
    if limit > 0:
        duration = _probe_duration(data)
        if duration is not None and duration > limit + 0.5:
            raise ValueError(f"录音超过 {int(limit)} 秒上限")
    model = _get_model()
    language = str(_cfg("language", "zh") or "zh").split("-")[0]
    started = time.perf_counter()
    try:
        # BytesIO 是文件对象；faster-whisper/PyAV 会按内容识别 webm/ogg/wav，不依赖扩展名。
        bio = io.BytesIO(data)
        segments, info = model.transcribe(
            bio, language=language, beam_size=5, vad_filter=True,
            condition_on_previous_text=False, without_timestamps=True)
        text = "".join(segment.text for segment in segments).strip()
    except Exception as exc:  # noqa: BLE001 转码/模型错误变成可读错误
        logger.warning("语音转写失败：%s", exc)
        raise RuntimeError("语音识别失败，请重新录一次或改用文字输入") from exc
    return {
        "text": text[:2000],
        "language": getattr(info, "language", language),
        "duration_sec": round(float(getattr(info, "duration", 0) or 0), 2),
        "took_ms": int((time.perf_counter() - started) * 1000),
        "format": fmt,
        "bytes": len(data),
    }


def _probe_duration(data: bytes) -> float | None:
    """用 PyAV 探测音频时长（不依赖扩展名）；探测不了时返回 None，交给转写阶段报错。"""
    try:
        import av

        with av.open(io.BytesIO(data)) as container:
            if container.duration is not None:
                return float(container.duration) / 1_000_000.0
            for stream in container.streams.audio:
                if stream.duration is not None and stream.time_base is not None:
                    return float(stream.duration * stream.time_base)
    except Exception:  # noqa: BLE001 无法探测时保持兼容
        return None
    return None
