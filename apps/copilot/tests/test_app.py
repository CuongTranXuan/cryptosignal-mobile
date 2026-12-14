import asyncio

import pytest
from httpx import ASGITransport, AsyncClient

from cryptosignal_copilot.analyze_prep import AnalyzePlan
from cryptosignal_copilot.schema import PatternShape, filter_preview_shapes


class FakeRunner:
    def __init__(self) -> None:
        self.requests: list = []

    async def run(self, plan: AnalyzePlan):
        self.requests.append(plan.request)
        request = plan.request
        yield "text", {"delta": "hello "}
        yield "text", {"delta": "world"}
        shape = PatternShape(
            id="s1",
            symbol=request.symbol,
            interval=request.interval,
            kind="trendline",
            name="Test line",
            status="preview",
            source="agent",
            confidence=0.7,
            points=[{"time": 1, "price": 2}, {"time": 3, "price": 4}],
            priceLow=None,
            priceHigh=None,
        )
        yield "shapes", {"shapes": [shape.model_dump()]}
        yield "done", {}


ANALYZE = {
    "symbol": "BTCUSDT",
    "interval": "1h",
    "from": 1,
    "to": 3,
    "closedCandles": [{"time": 1, "open": 1, "high": 2, "low": 1, "close": 2, "volume": 1}],
    "existingShapes": [],
    "prompt": "Find triangles",
}


@pytest.mark.asyncio
async def test_health_ok(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/v1/copilot/health")
    assert res.status_code == 200
    assert res.json()["model"] == "agentrouter/deepseek-v4-flash"


@pytest.mark.asyncio
async def test_bare_health_alias(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        bare = await client.get("/health")
        prefixed = await client.get("/v1/copilot/health")
    assert bare.status_code == 200
    assert bare.json() == prefixed.json()


@pytest.mark.asyncio
async def test_health_missing(monkeypatch):
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("LLM_API_STYLE", raising=False)
    monkeypatch.delenv("LLM_BASE_URL", raising=False)
    monkeypatch.delenv("LLM_MODEL", raising=False)
    from cryptosignal_copilot.app import create_app

    app = create_app(runner=FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/v1/copilot/health")
        bare = await client.get("/health")
    assert res.status_code == 503
    assert bare.status_code == 503


@pytest.mark.asyncio
async def test_analyze_sse(llm_env, test_app):
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/v1/copilot/analyze", json=ANALYZE)
    assert res.status_code == 200
    assert "event: meta" in res.text
    assert "event: text" in res.text
    assert "event: shapes" in res.text
    assert "event: done" in res.text


@pytest.mark.asyncio
async def test_analyze_invalid_reasoning_effort_400_json(llm_env, test_app):
    app = test_app(FakeRunner())
    bad = {**ANALYZE, "reasoning_effort": "not-a-tier"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/v1/copilot/analyze", json=bad)
    assert res.status_code == 400
    body = res.json()
    assert body["code"] == "invalid_reasoning_effort"
    assert "event:" not in res.text


@pytest.mark.asyncio
async def test_analyze_cursor_rejects_reasoning_effort(llm_env, test_app, omniroute_catalog_env):
    app = test_app(FakeRunner())
    bad = {**ANALYZE, "model": "cursor/auto", "reasoning_effort": "low"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/v1/copilot/analyze", json=bad)
    assert res.status_code == 400
    assert res.json()["code"] == "invalid_reasoning_effort"


@pytest.mark.asyncio
async def test_analyze_validation_error_422(llm_env, test_app):
    app = test_app(FakeRunner())
    bad = {**ANALYZE, "interval": "not-an-interval"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/v1/copilot/analyze", json=bad)
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_analyze_coalesce_single_run_per_latest(llm_env, test_app):
    class SlowFakeRunner:
        def __init__(self) -> None:
            self.calls: list[str] = []
            self.first_started = asyncio.Event()

        async def run(self, plan: AnalyzePlan):
            self.calls.append(plan.request.prompt)
            if len(self.calls) == 1:
                self.first_started.set()
                await asyncio.sleep(0.15)
            yield "text", {"delta": plan.request.prompt}
            yield "done", {}

    runner = SlowFakeRunner()
    app = test_app(runner)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Coalescing is per device: take the device cookie before the concurrent posts.
        await client.get("/v1/copilot/sessions")
        first = asyncio.create_task(
            client.post("/v1/copilot/analyze", json={**ANALYZE, "prompt": "first"})
        )
        await runner.first_started.wait()
        second = asyncio.create_task(
            client.post("/v1/copilot/analyze", json={**ANALYZE, "prompt": "second"})
        )
        await asyncio.sleep(0.05)
        third = asyncio.create_task(
            client.post("/v1/copilot/analyze", json={**ANALYZE, "prompt": "third"})
        )
        results = await asyncio.gather(first, second, third)

    assert runner.calls == ["first", "third"]
    assert all(r.status_code == 200 for r in results)
    superseded = [r for r in results if "superseded" in r.text]
    assert len(superseded) == 2
    assert any("event: text" in r.text and "third" in r.text for r in results)


@pytest.mark.asyncio
async def test_analyze_coalescing_is_per_device(llm_env, test_app):
    class SlowRunner:
        def __init__(self) -> None:
            self.calls: list[str] = []
            self.started = asyncio.Event()

        async def run(self, plan: AnalyzePlan):
            self.calls.append(plan.request.prompt)
            self.started.set()
            await asyncio.sleep(0.1)
            yield "text", {"delta": plan.request.prompt}
            yield "done", {}

    runner = SlowRunner()
    app = test_app(runner)
    transport = ASGITransport(app=app)
    async with (
        AsyncClient(transport=transport, base_url="http://test") as alice,
        AsyncClient(transport=transport, base_url="http://test") as bob,
    ):
        await alice.get("/v1/copilot/sessions")
        await bob.get("/v1/copilot/sessions")
        first = asyncio.create_task(
            alice.post("/v1/copilot/analyze", json={**ANALYZE, "prompt": "alice"})
        )
        await runner.started.wait()
        second = await bob.post("/v1/copilot/analyze", json={**ANALYZE, "prompt": "bob"})
        first_res = await first

    assert sorted(runner.calls) == ["alice", "bob"]
    assert "superseded" not in first_res.text and "alice" in first_res.text
    assert "superseded" not in second.text and "bob" in second.text


def test_filter_preview_shapes_drops_invalid():
    valid_raw = {
        "id": "ok",
        "symbol": "BTCUSDT",
        "interval": "1h",
        "kind": "trendline",
        "name": "Line",
        "status": "committed",
        "source": "agent",
        "confidence": 0.8,
        "points": [{"time": 1, "price": 1.0}, {"time": 2, "price": 2.0}],
        "priceLow": None,
        "priceHigh": None,
    }
    invalid_raw = {
        "id": "bad-poly",
        "symbol": "BTCUSDT",
        "interval": "1h",
        "kind": "polyline",
        "name": "Broken",
        "status": "preview",
        "source": "agent",
        "confidence": 0.5,
        "points": [{"time": 1, "price": 1.0}],
        "priceLow": None,
        "priceHigh": None,
    }
    valid, dropped = filter_preview_shapes([valid_raw, invalid_raw])
    assert dropped == ["bad-poly"]
    assert len(valid) == 1
    assert valid[0]["id"] == "ok"
    assert valid[0]["status"] == "preview"


def test_filter_preview_shapes_drops_points_outside_closed_times():
    on_window = {
        "id": "ok",
        "symbol": "BTCUSDT",
        "interval": "1h",
        "kind": "trendline",
        "name": "Line",
        "status": "preview",
        "source": "agent",
        "confidence": 0.8,
        "points": [{"time": 1, "price": 1.0}, {"time": 2, "price": 2.0}],
        "priceLow": None,
        "priceHigh": None,
    }
    off_window = {
        "id": "off",
        "symbol": "BTCUSDT",
        "interval": "1h",
        "kind": "trendline",
        "name": "Off",
        "status": "preview",
        "source": "agent",
        "confidence": 0.5,
        "points": [{"time": 1, "price": 1.0}, {"time": 99, "price": 2.0}],
        "priceLow": None,
        "priceHigh": None,
    }
    valid, dropped = filter_preview_shapes([on_window, off_window], {1, 2})
    assert [s["id"] for s in valid] == ["ok"]
    assert dropped == ["off"]


@pytest.mark.asyncio
async def test_analyze_rate_limit_429(llm_env, test_app, monkeypatch):
    monkeypatch.setenv("RATE_LIMIT_PER_MINUTE", "2")
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post("/v1/copilot/analyze", json=ANALYZE)).status_code == 200
        assert (await client.post("/v1/copilot/analyze", json=ANALYZE)).status_code == 200
        limited = await client.post("/v1/copilot/analyze", json=ANALYZE)
    assert limited.status_code == 429
    assert limited.json()["error"] == "rate limit exceeded"


@pytest.mark.asyncio
async def test_cors_origins_from_env(llm_env, test_app, monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com")
    app = test_app(FakeRunner())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.options(
            "/v1/copilot/health",
            headers={
                "Origin": "https://app.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == "https://app.example.com"
