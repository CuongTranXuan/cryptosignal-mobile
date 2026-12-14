from pathlib import Path

from cryptosignal_copilot.candidates import CandidateCatalog, DrawingCandidate
from cryptosignal_copilot.mcp_server import (
    get_klines,
    list_pattern_candidates,
    validate_shapes,
)


async def test_get_klines_delegates(monkeypatch):
    async def fake(symbol, interval, limit=500, **kwargs):
        assert symbol == "BTCUSDT"
        assert limit == 10
        return [{"open_time": 1}]

    monkeypatch.setattr("cryptosignal_copilot.mcp_server.fetch_klines", fake)
    out = await get_klines("BTCUSDT", "1h", 10)
    assert out == [{"open_time": 1}]


def test_agent_module_has_no_tool_decorator():
    lines = Path("src/cryptosignal_copilot/agent.py").read_text().splitlines()
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("#"):
            continue
        assert "@agent.tool_plain" not in line
        assert "def get_klines" not in line


def test_list_pattern_candidates_returns_ids(monkeypatch):
    fake_candidate = DrawingCandidate(
        id="cand_a",
        pattern_id="trendline",
        style="classic",
        score=0.9,
        swing_ids=[],
        shapes=[{"id": "shape_1", "kind": "trendline", "points": []}],
    )
    fake_catalog = CandidateCatalog(
        symbol="BTCUSDT",
        interval="1h",
        regime="range",
        atr=1.0,
        zigzag=[],
        candidates=[fake_candidate],
    )

    def fake_build(candles, *, symbol, interval):
        assert symbol == "BTCUSDT"
        assert interval == "1h"
        return fake_catalog

    monkeypatch.setattr(
        "cryptosignal_copilot.mcp_server.build_candidate_catalog",
        fake_build,
    )
    candle = {
        "time": 1_700_000_000,
        "open": 1.0,
        "high": 2.0,
        "low": 0.5,
        "close": 1.5,
        "volume": 10.0,
    }
    out = list_pattern_candidates([candle], "BTCUSDT", "1h")
    assert out["ids"] == ["cand_a"]
    assert out["candidates"][0]["shapes"] == fake_candidate.shapes


def test_validate_shapes_drops_off_candle_time():
    candles = [
        {
            "time": 1000,
            "open": 1.0,
            "high": 2.0,
            "low": 0.5,
            "close": 1.5,
            "volume": 1.0,
        },
        {
            "time": 2000,
            "open": 1.5,
            "high": 2.5,
            "low": 1.0,
            "close": 2.0,
            "volume": 1.0,
        },
    ]
    shapes = [
        {
            "id": "off-chart",
            "kind": "trendline",
            "name": "Bad line",
            "points": [
                {"time": 1000, "price": 1.0},
                {"time": 9999, "price": 2.0},
            ],
        }
    ]
    out = validate_shapes(
        shapes,
        symbol="BTCUSDT",
        interval="1h",
        candles=candles,
    )
    assert out["shapes"] == []
    assert out["dropped"] == [{"id": "off-chart", "reason": "off-candle"}]