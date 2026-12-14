"""Named analysis recipes per device."""

from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from tests.test_app import FakeRunner


@pytest.mark.asyncio
async def test_recipe_round_trip(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await client.get("/v1/copilot/health")
        created = await client.post(
            "/v1/copilot/recipes",
            json={
                "name": "Tam giác 1h",
                "prompt": "Tìm tam giác cân trên cửa sổ này",
                "intent": {
                    "style": "classic",
                    "requested_pattern": "symmetrical_triangle",
                    "bias": None,
                    "horizon": "swing",
                },
            },
        )
        assert created.status_code == 200
        listed = await client.get("/v1/copilot/recipes")
        assert listed.json()[0]["name"] == "Tam giác 1h"
        assert "points" not in listed.text