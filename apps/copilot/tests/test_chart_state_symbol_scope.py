"""Symbol-scoped chart doc: GET interval=* merges per-timeframe rows."""

from __future__ import annotations

import json
from typing import Any

import pytest
from sqlalchemy import func, select

from cryptosignal_copilot.chart_state import ALL_INTERVALS, ChartStateNotFoundError, ChartStateStore
from cryptosignal_copilot.db.models import ChartStateRow
from cryptosignal_copilot.schema import SessionChartContext
from cryptosignal_copilot.sessions_store import reset_sessions_store_for_tests
from tests.test_chart_state import Clock, chart_app as _chart_app_fixture, shape

chart_app = _chart_app_fixture

SYMBOL = "BTCUSDT"
T0 = 1_790_000_000


def _shape(sid: str, price: float, interval: str) -> dict[str, Any]:
    s = shape(sid, interval=interval, symbol=SYMBOL, origin="user")
    s["points"] = [{"time": T0, "price": price}, {"time": T0 + 14400 * 10, "price": price + 10.0}]
    return s


def _insert_row(
    session,
    session_id: str,
    interval: str,
    *,
    shapes: list[dict[str, Any]],
    updated_at: float,
    markers: list[dict[str, Any]] | None = None,
) -> None:
    doc = {
        "shapes": shapes,
        "markers": markers or [],
        "analysis": None,
        "summary_text": None,
        "model": None,
        "view": None,
    }
    row = ChartStateRow(
        session_id=session_id,
        symbol=SYMBOL,
        interval=interval,
        revision=1,
        doc=json.dumps(doc),
        updated_at=updated_at,
        analyzed_at=None,
        shape_count=len(shapes),
        has_analysis=False,
    )
    session.add(row)


@pytest.fixture
def symbol_charts(tmp_path):
    db = tmp_path / "symbol.sqlite3"
    sessions = reset_sessions_store_for_tests(db)
    clock = Clock(now=1_000.0)
    charts = ChartStateStore(database_url=sessions.database_url, clock=clock)
    created = sessions.create_session(
        title="BTC",
        model_id="agentrouter/deepseek-v4-flash",
        chart=SessionChartContext(symbol=SYMBOL, interval="1h", **{"from": 1, "to": 2}, candle_count=100),
    )
    sid = created.id
    with charts._session_factory() as session:  # noqa: SLF001
        _insert_row(
            session,
            sid,
            "1h",
            shapes=[_shape("shared", 100.0, "1h"), _shape("only-1h", 50.0, "1h")],
            updated_at=10.0,
        )
        _insert_row(
            session,
            sid,
            "4h",
            shapes=[_shape("shared", 200.0, "4h"), _shape("only-4h", 60.0, "4h")],
            updated_at=20.0,
        )
        session.commit()
    return charts, sid


def test_get_star_merges_rows_and_persists(symbol_charts):
    charts, sid = symbol_charts
    doc = charts.get_chart(sid, SYMBOL, ALL_INTERVALS)
    ids = {s["id"] for s in doc["shapes"]}
    assert ids == {"shared", "only-1h", "only-4h"}
    shared = next(s for s in doc["shapes"] if s["id"] == "shared")
    assert shared["points"][0]["price"] == 200.0
    assert doc["interval"] == ALL_INTERVALS
    assert doc["revision"] == 1

    charts.get_chart(sid, SYMBOL, ALL_INTERVALS)

    with charts._session_factory() as session:  # noqa: SLF001
        star_count = session.scalar(
            select(func.count())
            .select_from(ChartStateRow)
            .where(
                ChartStateRow.session_id == sid,
                ChartStateRow.symbol == SYMBOL,
                ChartStateRow.interval == ALL_INTERVALS,
            )
        )
        per_tf = session.scalars(
            select(ChartStateRow.interval).where(
                ChartStateRow.session_id == sid,
                ChartStateRow.symbol == SYMBOL,
                ChartStateRow.interval != ALL_INTERVALS,
            )
        ).all()
    assert star_count == 1
    assert sorted(per_tf) == ["1h", "4h"]


def test_get_star_miss_without_rows(symbol_charts):
    charts, sid = symbol_charts
    with pytest.raises(ChartStateNotFoundError):
        charts.get_chart(sid, "ETHUSDT", ALL_INTERVALS)


def test_save_analysis_star_merges_legacy_before_write(symbol_charts):
    charts, sid = symbol_charts
    new_ai = shape("ai-new", interval="1h", origin="ai")
    new_ai = {k: v for k, v in new_ai.items() if k not in ("kept", "edited")}
    doc = charts.save_analysis(
        sid,
        SYMBOL,
        ALL_INTERVALS,
        shapes=[new_ai],
        markers=[],
        analysis={"bias": "bullish", "confidence": 0.6, "no_valid_pattern": False},
        summary_text="Phân tích.",
        model="test-model",
    )
    ids = {s["id"] for s in doc["shapes"]}
    assert ids == {"shared", "only-1h", "only-4h", "ai-new"}
    assert doc["interval"] == ALL_INTERVALS
    with charts._session_factory() as session:  # noqa: SLF001
        per_tf = session.scalars(
            select(ChartStateRow.interval).where(
                ChartStateRow.session_id == sid,
                ChartStateRow.symbol == SYMBOL,
                ChartStateRow.interval != ALL_INTERVALS,
            )
        ).all()
    assert sorted(per_tf) == ["1h", "4h"]


@pytest.mark.asyncio
async def test_put_star_accepts_shape_drawn_interval(chart_app):
    from tests.test_chart_state import _client, _session, _url

    async with _client(chart_app()) as client:
        sid = await _session(client)
        res = await client.put(
            _url(sid, SYMBOL, ALL_INTERVALS),
            json={"shapes": [shape("drawn-1h", interval="1h")]},
        )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["interval"] == ALL_INTERVALS
    assert body["shapes"][0]["interval"] == "1h"