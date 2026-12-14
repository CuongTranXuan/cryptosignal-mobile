"""BYOK llm_connections API and analyze integration."""

from __future__ import annotations

from functools import partial

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from cryptosignal_copilot.app import create_app
from cryptosignal_copilot.config import sqlite_url_for_path
from cryptosignal_copilot.connections import reset_connection_store_for_tests
from cryptosignal_copilot.model_catalog import ModelsCatalog, default_fetch_models
from cryptosignal_copilot.model_probe import ModelProbeService
from cryptosignal_copilot.sessions_store import reset_sessions_store_for_tests
from tests.probe_fixtures import all_ok_transport
from tests.test_app import ANALYZE, FakeRunner

CONNECTION_SECRET = "sk-test-secret-value"


def _dual_host_models_transport(request: httpx.Request) -> httpx.Response:
    if not request.url.path.endswith("/models"):
        return httpx.Response(404)
    host = request.url.host or ""
    if host == "alpha.test":
        return httpx.Response(200, json={"data": [{"id": "alpha", "owned_by": "alpha"}]})
    if host == "beta.test":
        return httpx.Response(200, json={"data": [{"id": "beta", "owned_by": "beta"}]})
    return httpx.Response(200, json={"data": []})


def _deepseek_models_transport(request: httpx.Request) -> httpx.Response:
    if request.url.path.endswith("/models"):
        return httpx.Response(200, json={"data": [{"id": "deepseek-chat", "owned_by": "deepseek"}]})
    return httpx.Response(404)


def _byok_test_app(runner, tmp_path, monkeypatch):
    monkeypatch.setenv("COPILOT_RUN_DB_MIGRATIONS", "true")
    monkeypatch.setenv("DATABASE_URL", sqlite_url_for_path(tmp_path / "sessions.sqlite3"))
    db = tmp_path / "sessions.sqlite3"
    store = reset_sessions_store_for_tests(db)
    reset_connection_store_for_tests(database_url=store.database_url)
    transport = httpx.MockTransport(_deepseek_models_transport)
    catalog = ModelsCatalog(fetch_models=partial(default_fetch_models, transport=transport))
    catalog.clear_cache()
    probe = ModelProbeService(catalog, transport=all_ok_transport())
    return create_app(
        runner=runner,
        models_catalog=catalog,
        sessions_store=store,
        model_probe=probe,
    )


@pytest.mark.asyncio
async def test_connection_key_is_write_only(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await client.get("/v1/copilot/health")
        created = await client.post(
            "/v1/copilot/connections",
            json={
                "preset": "deepseek",
                "style": "openai",
                "base_url": "https://api.deepseek.com",
                "api_key": "sk-test-secret-value",
                "label": "Desk",
            },
        )
        assert created.status_code == 200
        body = created.json()
        assert body["key_last4"] == "alue"
        assert "sk-test" not in created.text
        listed = await client.get("/v1/copilot/connections")
        assert listed.json()[0]["id"] == body["id"]
        assert "api_key" not in listed.text


@pytest.mark.asyncio
async def test_connection_post_requires_verified_device(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        denied = await client.post(
            "/v1/copilot/connections",
            json={
                "preset": "deepseek",
                "style": "openai",
                "base_url": "https://api.deepseek.com",
                "api_key": "sk-test",
                "label": "Desk",
            },
        )
    assert denied.status_code == 401
    assert denied.json()["code"] == "device_required"


@pytest.mark.asyncio
async def test_two_connections_do_not_share_catalog_cache(llm_env, tmp_path, monkeypatch):
    monkeypatch.setenv("COPILOT_RUN_DB_MIGRATIONS", "true")
    monkeypatch.setenv("DATABASE_URL", sqlite_url_for_path(tmp_path / "dual.sqlite3"))
    db = tmp_path / "dual.sqlite3"
    store = reset_sessions_store_for_tests(db)
    reset_connection_store_for_tests(database_url=store.database_url)
    transport = httpx.MockTransport(_dual_host_models_transport)
    catalog = ModelsCatalog(fetch_models=partial(default_fetch_models, transport=transport))
    probe = ModelProbeService(catalog, transport=all_ok_transport())
    app = create_app(
        runner=FakeRunner(),
        models_catalog=catalog,
        sessions_store=store,
        model_probe=probe,
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await client.get("/v1/copilot/health")
        first = await client.post(
            "/v1/copilot/connections",
            json={
                "preset": "custom",
                "style": "openai",
                "base_url": "https://alpha.test",
                "api_key": "sk-a",
                "label": "Alpha",
            },
        )
        second = await client.post(
            "/v1/copilot/connections",
            json={
                "preset": "custom",
                "style": "openai",
                "base_url": "https://beta.test",
                "api_key": "sk-b",
                "label": "Beta",
            },
        )
        conn_alpha = first.json()["id"]
        conn_beta = second.json()["id"]
        models = await client.get("/v1/copilot/models")
        assert models.status_code == 200
        rows = models.json()["models"]
        alpha_rows = [m for m in rows if m["id"] == "alpha"]
        beta_rows = [m for m in rows if m["id"] == "beta"]
        assert len(alpha_rows) == 1
        assert len(beta_rows) == 1
        assert alpha_rows[0]["connection_id"] == conn_alpha
        assert beta_rows[0]["connection_id"] == conn_beta


@pytest.mark.asyncio
async def test_models_list_includes_connection_id(llm_env, tmp_path, monkeypatch):
    app = _byok_test_app(FakeRunner(), tmp_path, monkeypatch)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await client.get("/v1/copilot/health")
        created = await client.post(
            "/v1/copilot/connections",
            json={
                "preset": "deepseek",
                "style": "openai",
                "base_url": "https://api.deepseek.com",
                "api_key": CONNECTION_SECRET,
                "label": "Desk",
            },
        )
        conn_id = created.json()["id"]
        models = await client.get("/v1/copilot/models")
        assert models.status_code == 200
        body = models.json()
        assert body["models"]
        assert all(m.get("connection_id") == conn_id for m in body["models"])
        assert CONNECTION_SECRET not in models.text
        assert "sk-test" not in models.text


class _CountingRunner(FakeRunner):
    def __init__(self) -> None:
        self.run_calls = 0

    async def run(self, plan):
        self.run_calls += 1
        async for item in super().run(plan):
            yield item


@pytest.mark.asyncio
async def test_analyze_rejects_foreign_connection_id(llm_env, tmp_path, monkeypatch):
    runner = _CountingRunner()
    app = _byok_test_app(runner, tmp_path, monkeypatch)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as owner_a:
        await owner_a.get("/v1/copilot/health")
        created = await owner_a.post(
            "/v1/copilot/connections",
            json={
                "preset": "deepseek",
                "style": "openai",
                "base_url": "https://api.deepseek.com",
                "api_key": CONNECTION_SECRET,
                "label": "Desk",
            },
        )
        conn_id = created.json()["id"]
    async with AsyncClient(transport=transport, base_url="http://test") as owner_b:
        await owner_b.get("/v1/copilot/health")
        res = await owner_b.post(
            "/v1/copilot/analyze",
            json={**ANALYZE, "model": "deepseek-chat", "connection_id": conn_id},
        )
    assert res.status_code == 404
    assert res.json()["code"] == "connection_not_found"
    assert runner.run_calls == 0