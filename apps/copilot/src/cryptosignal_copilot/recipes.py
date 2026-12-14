from __future__ import annotations

import time
import uuid

from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from cryptosignal_copilot.db.engine import get_engine
from cryptosignal_copilot.db.migrate import run_db_migrations
from cryptosignal_copilot.db.models import AnalysisRecipeRow
from cryptosignal_copilot.intent_prep import assert_valid_intent
from cryptosignal_copilot.prep_errors import AnalyzePrepError
from cryptosignal_copilot.schema import AnalyzeIntent

MAX_RECIPES_PER_OWNER = 20


class RecipePublic(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    intent: AnalyzeIntent
    prompt: str


class CreateRecipeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    prompt: str
    intent: AnalyzeIntent

    @field_validator("name")
    @classmethod
    def _name_len(cls, value: str) -> str:
        trimmed = value.strip()
        if not (1 <= len(trimmed) <= 80):
            raise ValueError("name must be 1 to 80 characters")
        return trimmed

    @field_validator("prompt")
    @classmethod
    def _prompt_len(cls, value: str) -> str:
        trimmed = value.strip()
        if not (1 <= len(trimmed) <= 2000):
            raise ValueError("prompt must be 1 to 2000 characters")
        return trimmed


def _row_to_public(row: AnalysisRecipeRow) -> RecipePublic:
    return RecipePublic(
        id=row.id,
        name=row.name,
        intent=AnalyzeIntent.model_validate_json(row.intent_json),
        prompt=row.prompt,
    )


class RecipeStore:
    def __init__(self, *, database_url: str | None = None, run_migrations: bool = False) -> None:
        self._engine = get_engine(database_url)
        self._session_factory = sessionmaker(bind=self._engine, expire_on_commit=False)
        if run_migrations:
            run_db_migrations(database_url, force=True)

    def _session(self) -> Session:
        return self._session_factory()

    def create_recipe(
        self,
        owner_id: str,
        *,
        name: str,
        intent: AnalyzeIntent,
        prompt: str,
    ) -> RecipePublic:
        validated = assert_valid_intent(intent)
        with self._session() as session:
            count = session.scalar(
                select(func.count())
                .select_from(AnalysisRecipeRow)
                .where(AnalysisRecipeRow.owner_id == owner_id)
            )
            if count is not None and count >= MAX_RECIPES_PER_OWNER:
                raise AnalyzePrepError(
                    "recipe_limit",
                    409,
                    "Đã đạt giới hạn công thức cho thiết bị này",
                )
            row = AnalysisRecipeRow(
                id=str(uuid.uuid4()),
                owner_id=owner_id,
                name=name,
                intent_json=validated.model_dump_json(),
                prompt=prompt,
                created_at=time.time(),
            )
            session.add(row)
            session.commit()
            session.refresh(row)
        return _row_to_public(row)

    def list_recipes(self, owner_id: str) -> list[RecipePublic]:
        with self._session() as session:
            rows = session.execute(
                select(AnalysisRecipeRow)
                .where(AnalysisRecipeRow.owner_id == owner_id)
                .order_by(AnalysisRecipeRow.created_at.asc())
            ).scalars()
            return [_row_to_public(row) for row in rows]

    def delete_recipe(self, owner_id: str, recipe_id: str) -> bool:
        with self._session() as session:
            row = session.get(AnalysisRecipeRow, recipe_id)
            if row is None or row.owner_id != owner_id:
                return False
            session.delete(row)
            session.commit()
            return True


_default_store: RecipeStore | None = None


def get_recipe_store() -> RecipeStore:
    global _default_store
    if _default_store is None:
        _default_store = RecipeStore()
    return _default_store


def reset_recipe_store_for_tests(*, database_url: str | None = None) -> RecipeStore:
    global _default_store
    from cryptosignal_copilot.db.engine import reset_engine_for_tests

    reset_engine_for_tests()
    _default_store = RecipeStore(database_url=database_url, run_migrations=True)
    return _default_store


def create_recipe(
    owner_id: str, *, name: str, intent: AnalyzeIntent, prompt: str
) -> RecipePublic:
    return get_recipe_store().create_recipe(
        owner_id, name=name, intent=intent, prompt=prompt
    )


def list_recipes(owner_id: str) -> list[RecipePublic]:
    return get_recipe_store().list_recipes(owner_id)


def delete_recipe(owner_id: str, recipe_id: str) -> bool:
    return get_recipe_store().delete_recipe(owner_id, recipe_id)