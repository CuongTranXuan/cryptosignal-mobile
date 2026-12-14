"""Named analysis recipes per device."""

from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from cryptosignal_copilot.candidates import CandidateCatalog, DrawingCandidate
from cryptosignal_copilot.intent_step import _filter_candidates
from cryptosignal_copilot.schema import AnalyzeIntent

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


@pytest.mark.asyncio
async def test_recipe_pattern_ids_round_trip(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await client.get("/v1/copilot/health")
        created = await client.post(
            "/v1/copilot/recipes",
            json={
                "name": "Hai mẫu",
                "prompt": "Tìm cả hai",
                "intent": {
                    "style": "classic",
                    "pattern_ids": ["symmetrical_triangle", "head_and_shoulders"],
                    "requested_pattern": "double_top",
                },
            },
        )
        assert created.status_code == 200
        body = created.json()
        assert body["intent"]["pattern_ids"] == [
            "symmetrical_triangle",
            "head_and_shoulders",
        ]
        listed = await client.get("/v1/copilot/recipes")
        row = next(r for r in listed.json() if r["id"] == body["id"])
        assert row["intent"]["pattern_ids"] == body["intent"]["pattern_ids"]


def test_filter_candidates_pattern_ids_ignore_requested_boost():
    catalog = CandidateCatalog(
        symbol="X",
        interval="1h",
        regime="range",
        atr=1.0,
        zigzag=[],
        candidates=[
            DrawingCandidate(
                id="dt_aaaaaaaaaaaa",
                pattern_id="double_top",
                style="classic",
                score=0.95,
                swing_ids=[],
                name="double top",
                shapes=[{"id": "s1"}],
            ),
            DrawingCandidate(
                id="st_bbbbbbbbbbbb",
                pattern_id="symmetrical_triangle",
                style="classic",
                score=0.7,
                swing_ids=[],
                name="sym tri",
                shapes=[{"id": "s2"}],
            ),
            DrawingCandidate(
                id="hs_cccccccccccc",
                pattern_id="head_and_shoulders",
                style="classic",
                score=0.65,
                swing_ids=[],
                name="h&s",
                shapes=[{"id": "s3"}],
            ),
        ],
    )
    intent = AnalyzeIntent(
        style="classic",
        pattern_ids=["symmetrical_triangle", "head_and_shoulders"],
        requested_pattern="double_top",
    )
    pool = _filter_candidates(catalog, intent)
    assert [c.pattern_id for c in pool] == ["symmetrical_triangle", "head_and_shoulders"]
    assert pool[0].pattern_id != "double_top"