# -*- coding: utf-8 -*-
"""VistaVoice 独立资料导入 worker（生产 Docker Compose / 多进程部署用）。

用法（在 backend/ 目录或容器 WORKDIR /app）:
    python -m app.worker

与 API 进程分开运行：API 服务设置 `VV_IMPORT_WORKER=0` 关闭进程内线程，
本进程持续消费 import_task 队列（上传 → 解析 → LLM 草稿），发布仍由管理端接口在请求内完成。
数据库迁移由部署流程（Alembic / Compose migrate 服务）负责，worker 启动时只重排中断任务。
"""
from __future__ import annotations

import logging
import signal
import threading

from app.config import get_config
from app.services import imports

logger = logging.getLogger("vistavoice.worker")


def _poll_seconds() -> float:
    try:
        value = float(getattr(get_config().imports, "poll_seconds", 0.5))
    except Exception:  # noqa: BLE001 配置异常时用保守默认值
        value = 0.5
    return max(0.1, value)


def run_once(limit: int = 1) -> int:
    """消费一轮排队的导入任务，返回本轮处理数量（测试可直接调用）。"""
    return imports.run_pending(limit=limit)


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    stop = threading.Event()

    def _handle(signum, _frame):
        logger.info("收到信号 %s，准备退出", signum)
        stop.set()

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _handle)
        except (ValueError, OSError):  # Windows 非主线程等场景
            pass
    requeued = imports.requeue_interrupted()
    logger.info("资料导入 worker 已启动（重排中断任务 %s 个）", requeued)
    while not stop.is_set():
        try:
            handled = run_once(limit=1)
        except Exception:  # noqa: BLE001 worker 不因单轮异常退出
            logger.exception("资料导入 worker 轮询异常")
            handled = 0
        if not handled:
            stop.wait(_poll_seconds())
    logger.info("资料导入 worker 已停止")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
