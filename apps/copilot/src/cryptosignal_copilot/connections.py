from __future__ import annotations

import os
import time
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from cryptosignal_copilot.config import LlmConfig
from cryptosignal_copilot.db.engine import get_engine
from cryptosignal_copilot.db.migrate import run_db_migrations
from cryptosignal_copilot.db.models import LlmConnectionRow

PRESETS: dict[str, tuple[str, str]] = {
    "omniroute": ("openai", "http://127.0.0.1:20128/v1"),
    "openai": ("openai", "https://api.openai.com/v1"),
    "anthropic": ("anthropic", "https://api.anthropic.com"),
    "gemini": ("openai", "https://generativelanguage.googleapis.com/v1beta/openai/"),
    "deepseek": ("openai", "https://api.deepseek.com"),
    "glm": ("openai", "https://open.bigmodel.cn/api/paas/v4"),
    "custom": ("openai", ""),
}

PRESET_IDS = frozenset(PRESETS)


class ConnectionPublic(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    preset: str
    style: Literal["openai", "anthropic"]
    base_url: str
    label: str
    enabled: bool
    key_last4: str


class PresetPublic(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    style: Literal["openai", "anthropic"]
    base_url: str


class CreateConnectionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset: str
    style: Literal["openai", "anthropic"]
    base_url: str
    api_key: str
    label: str

    @field_validator("api_key")
    @classmethod
    def _non_empty_key(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("api_key is required")
        return value

    @field_validator("base_url")
    @classmethod
    def _strip_base_url(cls, value: str) -> str:
        return value.rstrip()

    @field_validator("preset")
    @classmethod
    def _known_preset(cls, value: str) -> str:
        if value not in PRESET_IDS:
            raise ValueError(f"unknown preset: {value}")
        return value


def _key_last4(api_key: str) -> str:
    key = api_key.strip()
    if len(key) <= 4:
        return key
    return key[-4:]


def _row_to_public(row: LlmConnectionRow) -> ConnectionPublic:
    style: Literal["openai", "anthropic"] = (
        "anthropic" if row.style == "anthropic" else "openai"
    )
    return ConnectionPublic(
        id=row.id,
        preset=row.preset,
        style=style,
        base_url=row.base_url,
        label=row.label,
        enabled=row.enabled,
        key_last4=_key_last4(row.api_key),
    )


class ConnectionStore:
    def __init__(self, *, database_url: str | None = None, run_migrations: bool = False) -> None:
        self._engine = get_engine(database_url)
        self._session_factory = sessionmaker(bind=self._engine, expire_on_commit=False)
        if run_migrations:
            run_db_migrations(database_url, force=True)

    def _session(self) -> Session:
        return self._session_factory()

    def create_connection(
        self,
        owner_id: str,
        *,
        preset: str,
        style: str,
        base_url: str,
        api_key: str,
        label: str,
    ) -> ConnectionPublic:
        row = LlmConnectionRow(
            id=str(uuid.uuid4()),
            owner_id=owner_id,
            preset=preset,
            style=style,
            base_url=base_url.rstrip(),
            api_key=api_key.strip(),
            label=label,
            enabled=True,
            created_at=time.time(),
        )
        with self._session() as session:
            session.add(row)
            session.commit()
            session.refresh(row)
        return _row_to_public(row)

    def list_connections(self, owner_id: str) -> list[ConnectionPublic]:
        with self._session() as session:
            rows = session.execute(
                select(LlmConnectionRow)
                .where(LlmConnectionRow.owner_id == owner_id)
                .order_by(LlmConnectionRow.created_at.asc())
            ).scalars()
            return [_row_to_public(row) for row in rows]

    def delete_connection(self, owner_id: str, connection_id: str) -> bool:
        with self._session() as session:
            row = session.get(LlmConnectionRow, connection_id)
            if row is None or row.owner_id != owner_id:
                return False
            session.delete(row)
            session.commit()
            return True

    def config_for(self, owner_id: str, connection_id: str) -> LlmConfig:
        with self._session() as session:
            row = session.get(LlmConnectionRow, connection_id)
            if row is None or row.owner_id != owner_id or not row.enabled:
                raise KeyError(connection_id)
            timeout_s = float(os.environ.get("LLM_TIMEOUT_S", "60"))
            return LlmConfig(
                style=row.style,
                base_url=row.base_url.rstrip("/"),
                api_key=row.api_key,
                model="",
                timeout_s=timeout_s,
            )


_default_store: ConnectionStore | None = None


def get_connection_store() -> ConnectionStore:
    global _default_store
    if _default_store is None:
        _default_store = ConnectionStore()
    return _default_store


def reset_connection_store_for_tests(*, database_url: str | None = None) -> ConnectionStore:
    global _default_store
    from cryptosignal_copilot.db.engine import reset_engine_for_tests

    reset_engine_for_tests()
    _default_store = ConnectionStore(database_url=database_url, run_migrations=True)
    return _default_store


def list_presets() -> list[PresetPublic]:
    out: list[PresetPublic] = []
    for preset_id, (style, base_url) in PRESETS.items():
        typed_style: Literal["openai", "anthropic"] = (
            "anthropic" if style == "anthropic" else "openai"
        )
        out.append(PresetPublic(id=preset_id, style=typed_style, base_url=base_url))
    return out


def create_connection(owner_id: str, *, preset: str, style: str, base_url: str, api_key: str, label: str) -> ConnectionPublic:
    return get_connection_store().create_connection(
        owner_id,
        preset=preset,
        style=style,
        base_url=base_url,
        api_key=api_key,
        label=label,
    )


def list_connections(owner_id: str) -> list[ConnectionPublic]:
    return get_connection_store().list_connections(owner_id)


def delete_connection(owner_id: str, connection_id: str) -> bool:
    return get_connection_store().delete_connection(owner_id, connection_id)


def config_for(owner_id: str, connection_id: str) -> LlmConfig:
    return get_connection_store().config_for(owner_id, connection_id)