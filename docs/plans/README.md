# Implementation plans

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Do one plan, stop, and wait. Steps inside a plan use checkbox syntax.

**Goal:** Renovate the web terminal along `docs/roadmap.md` without a second architecture.

**Architecture:** The copilot already speaks OpenAI-style and Anthropic-style APIs from env vars, lists models, and stores sessions per device. Plans extend those seams. They do not add a gateway, a chart engine, or an account system.

**Tech Stack:** FastAPI, pydantic, SQLAlchemy, Alembic, Next.js 16, Zustand, Vitest, pytest. Lightweight Charts stays.

## Global constraints

Every plan includes these. A task that needs an exception says so in that plan and nowhere else.

- Reuse the function, route, and store that already exist. No new dependency, except plan 12 (`mcp`).
- Do not register tools on the pydantic-ai `Agent`. `apps/copilot/tests/test_agent_no_klines_tool.py` stays green.
- No order placement, balances, or exchange private keys.
- No TradingView Charting Library. Drawing stays on the current Lightweight Charts overlay.
- No OAuth, no browser-cookie login to ChatGPT or Claude, no auto-fallback router. OmniRoute is a base URL plus the key from its API Keys page.
- Provider API keys live in the copilot database. Responses, logs, and the web bundle never contain the full key.
- One plan at a time, in the order below. Do not open the next plan in the same session.
- One git commit per task. Do not amend and do not force-push.
- A failing test outside the task stops the work. Do not delete or loosen that test.
- New user-facing chrome matches the surrounding language. Copilot chrome is Vietnamese.
- `PatternShape` in `apps/copilot/src/cryptosignal_copilot/schema.py` is `extra="forbid"`. A new shape field is added there, with a default, in the same task that sends it. The web schema in `apps/web/lib/pattern-shape.ts` is `.strict()` and changes in that same task.

## Order

| # | File | Stop when |
|---|---|---|
| 1 | `2026-12-14-01-cleanup.md` | `pytest -q` and `pnpm test` pass, and the deleted names have zero matches. |
| 2 | `2026-12-14-02-probe-auth.md` | A cookie-less `POST /v1/copilot/models/probe` returns 401. A second request on the same client returns 200. |
| 3 | `2026-12-14-03-byok.md` | A connection can be created, listed without its key, and selected in the existing model picker. |
| 4 | `2026-12-14-04-recipes.md` | A saved recipe reruns on a different symbol and does not copy shapes across. |
| 5 | `2026-12-14-05-symbol-drawings.md` | Switching `1h` to `4h` keeps the same shapes. Old per-interval rows are still in the database. |
| 6 | `2026-12-14-06-preview-stop-steps.md` | AI shapes land in preview, Stop aborts the fetch, and the step list renders events that already exist. |
| 7 | `2026-12-14-07-drawing-tools.md` | Horizontal line, ray, text, measure, magnet, lock, and hide work on the current overlay. |
| 8 | `2026-12-14-08-compare.md` | A second pane shows another symbol's saved drawings. There is still one chart store. |
| 9 | `2026-12-14-09-server-candles.md` | An analyze request with an empty `closedCandles` list is filled by `fetch_klines`. A non-empty list is not replaced. |
| 10 | `2026-12-14-10-layout-lang.md` | Under 800px the panels stack. `html lang` is `vi`. |
| 11 | `2026-12-14-11-feedback-summary.md` | The feedback export includes keep and reject counts. |
| 12 | `2026-12-14-12-harness.md` | Three stdio tools call existing functions. The in-app agent still has no tools. |

## Not started

These are in the roadmap and have no plan on purpose. Do not write them.

- Real autoscan. The scheduler is removed in plan 1. A scan needs plan 9 and a product decision about which symbols to walk.
- Fib retracement and parallel channel as their own tools. Plan 7 does not add them.
- Gann, pitchforks, Elliott pens, brushes, emojis, long/short position tools.
- Hosted HTTP MCP, durable multi-process rate limits, funding, open interest, and news clients.
Plan 4 task 3 adds `pattern_ids`. Do not add that field in tasks 1 or 2.

## Commands

```bash
cd apps/copilot && python -m pytest -q
cd apps/web && pnpm test
```

Run only the test named in the task while iterating. Run the suite for that app before the plan's last commit.
