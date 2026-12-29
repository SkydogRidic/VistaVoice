# -*- coding: utf-8 -*-
"""Alembic 环境：URL 由调用方注入（应用启动）或环境变量 VV_DATABASE_URL 提供。"""
from __future__ import annotations

import os
import sys
from logging.config import fileConfig
from pathlib import Path

from alembic import context
from sqlalchemy import create_engine, pool

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name, disable_existing_loggers=False)


def _database_url() -> str:
    override = config.attributes.get("database_url")
    if override:
        return override
    env_url = os.environ.get("VV_DATABASE_URL") or os.environ.get("XJ_DATABASE_URL")
    if env_url:
        return env_url
    configured = config.get_main_option("sqlalchemy.url") or ""
    if configured and not configured.startswith("postgresql://CHANGE_ME"):
        return configured
    from app.db import database_url
    return database_url()


target_metadata = None


def run_migrations_offline() -> None:
    url = _database_url().replace("postgresql+psycopg://", "postgresql://", 1)
    context.configure(url=url, target_metadata=target_metadata, literal_binds=True,
                      dialect_opts={"paramstyle": "named"})
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    url = _database_url().replace("postgresql+psycopg://", "postgresql://", 1)
    connectable = create_engine(url, poolclass=pool.NullPool)
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata,
                          compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
