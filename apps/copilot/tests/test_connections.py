"""BYOK llm_connections API and analyze integration."""

from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from tests.test_app import ANALYZE, FakeRunner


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