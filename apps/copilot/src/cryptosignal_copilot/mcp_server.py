"""Read-only stdio MCP tools over existing candle and drawing helpers."""

from __future__ import annotations

from cryptosignal_copilot.candidates import build_candidate_catalog
from cryptosignal_copilot.klines import fetch_klines
from cryptosignal_copilot.schema import Candle, filter_preview_details

try:
    from mcp.server.fastmcp import FastMCP
except ModuleNotFoundError:
    from mcp.server.mcpserver import MCPServer as FastMCP


async def get_klines(symbol: str, interval: str, limit: int = 500) -> list[dict]:
    candles = await fetch_klines(symbol, interval, limit=limit)
    out: list[dict] = []
    for candle in candles:
        if isinstance(candle, dict):
            out.append(candle)
        else:
            out.append(candle.model_dump())
    return out


def list_pattern_candidates(candles: list[dict], symbol: str, interval: str) -> dict:
    parsed = [Candle.model_validate(c) for c in candles]
    catalog = build_candidate_catalog(parsed, symbol=symbol, interval=interval)
    return {
        "symbol": catalog.symbol,
        "interval": catalog.interval,
        "ids": [c.id for c in catalog.candidates],
        "candidates": [
            {
                "id": c.id,
                "pattern_id": c.pattern_id,
                "score": c.score,
                "shapes": c.shapes,
            }
            for c in catalog.candidates
        ],
    }


def validate_shapes(
    shapes: list[dict],
    *,
    symbol: str,
    interval: str,
    candles: list[dict],
) -> dict:
    allowed_times = {int(c["time"]) for c in candles}
    kept, dropped = filter_preview_details(
        shapes,
        allowed_times,
        symbol=symbol,
        interval=interval,
    )
    return {
        "shapes": kept,
        "dropped": [{"id": item[0], "reason": item[1]} for item in dropped],
    }


def build_mcp() -> FastMCP:
    server = FastMCP("cryptosignal-chart-drawings")
    server.add_tool(get_klines)
    server.add_tool(list_pattern_candidates)
    server.add_tool(validate_shapes)
    return server


if __name__ == "__main__":
    build_mcp().run()