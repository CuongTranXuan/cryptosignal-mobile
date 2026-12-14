# Server candles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `POST /v1/copilot/analyze` with an empty `closedCandles` list loads that window from Binance. A non-empty list is used as sent.

**Architecture:** `fetch_klines` already loads higher-timeframe candles inside `analyze_prep._htf_context`. Call it for the primary window only when the list is empty. The web client keeps sending candles. This plan does not change the web app.

**Tech Stack:** `fetch_klines` in `apps/copilot/src/cryptosignal_copilot/klines.py`, `prepare_analyze` in `analyze_prep.py`.

## Global Constraints

`docs/plans/README.md`. Also:

- Do not replace a non-empty `closedCandles`.
- Do not add a new HTTP client. `fetch_klines(symbol, interval, limit)` is the call.
- `limit` is `request.candle_count` when set, otherwise the existing default candle count in config (`DEFAULT_CANDLE_COUNT`). Clamp with the same hard max the candle budget already uses. If that helper is unclear, clamp to 1000 and do not invent a second formula.
- Map `fetch_klines` rows into `Candle` with the existing candle fields. Read `class Candle` before mapping. Do not rename fields.

## File map

- Modify: `apps/copilot/src/cryptosignal_copilot/analyze_prep.py`
- Test: `apps/copilot/tests/test_analyze_fetches_candles.py`

### Task 1: Fill an empty window

**Interfaces:**
- Consumes: `fetch_klines`
- Produces: `prepare_analyze` sees a non-empty `closedCandles` even when the request list was empty. The HTTP test does not call Binance. Patch `fetch_klines`.

- [ ] **Step 1: Write the failing test**

`fetch_klines` returns `list[Candle]`. `Candle` fields are `time`, `open`, `high`, `low`, `close`, `volume`. Reuse `ANALYZE` from `tests/test_app.py`.

```python
async def test_empty_closed_candles_are_fetched(llm_env, test_app, monkeypatch):
    from tests.test_app import ANALYZE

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
```

`FakeRunner` and `test_app` live in `tests/test_app.py`. `FakeRunner.run` does not record the request today. Add `self.requests: list = []` in `__init__` and `self.requests.append(plan.request)` as the first line of `run`. A second test posts `ANALYZE` unchanged and asserts `seen` is still empty.

- [ ] **Step 2: Run it**

Run: `cd apps/copilot && python -m pytest tests/test_analyze_fetches_candles.py -q`

Expected: FAIL.

- [ ] **Step 3: Fetch only when the list is empty**

At the start of `prepare_analyze`, if `not request.closedCandles`, assign the mapped candles onto the request copy that function already builds. If `fetch_klines` raises, use the existing analyze error path (the SSE `error` event). Do not swallow it.

- [ ] **Step 4: Run the new file and `python -m pytest -q`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/copilot
git commit -m "feat: fetch primary candles when the client sends none"
```
