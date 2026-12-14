import pytest
import httpx
from httpx import ASGITransport, AsyncClient

from cryptosignal_copilot.schema import Candle
from tests.test_app import ANALYZE, FakeRunner


@pytest.mark.asyncio
async def test_empty_closed_candles_are_fetched(llm_env, test_app, monkeypatch):
    seen: dict[str, object] = {}

    async def fake_fetch(symbol, interval, limit=500, **kwargs):
        seen["symbol"] = symbol
        seen["limit"] = limit
        return [Candle(time=1, open=1, high=2, low=1, close=2, volume=1)]

    monkeypatch.setattr(
        "cryptosignal_copilot.analyze_prep.fetch_klines", fake_fetch
    )
    runner = FakeRunner()
    app = test_app(runner)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/copilot/analyze",
            json={**ANALYZE, "closedCandles": []},
        )
    assert res.status_code == 200
    assert seen["symbol"] == "BTCUSDT"
    assert runner.requests[0].closedCandles[0].time == 1


@pytest.mark.asyncio
async def test_nonempty_closed_candles_are_not_fetched(llm_env, test_app, monkeypatch):
    seen: dict[str, object] = {}

    async def fake_fetch(symbol, interval, limit=500, **kwargs):
        seen["symbol"] = symbol
        seen["limit"] = limit
        return [Candle(time=99, open=1, high=2, low=1, close=2, volume=1)]

    monkeypatch.setattr(
        "cryptosignal_copilot.analyze_prep.fetch_klines", fake_fetch
    )
    runner = FakeRunner()
    app = test_app(runner)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/copilot/analyze",
            json=ANALYZE,
        )
    assert res.status_code == 200
    assert "symbol" not in seen
    assert runner.requests[0].closedCandles[0].time == 1


@pytest.mark.asyncio
async def test_fetch_klines_failure_returns_candles_unavailable(llm_env, test_app, monkeypatch):
    async def fake_fetch(symbol, interval, limit=500, **kwargs):
        raise httpx.HTTPError("binance down")

    monkeypatch.setattr(
        "cryptosignal_copilot.analyze_prep.fetch_klines", fake_fetch
    )
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/copilot/analyze",
            json={**ANALYZE, "closedCandles": []},
        )
    assert res.status_code == 503
    body = res.json()
    assert body["code"] == "candles_unavailable"
    assert body["code"] != "upstream_unreachable"
