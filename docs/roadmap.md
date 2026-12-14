# CryptoSignal roadmap

### BLUF

**The product surface is the web terminal. Users connect OmniRoute or a provider API key from a settings panel, pick a model in the bar that already exists, save a drawing-and-research recipe, and keep drawings when the timeframe changes.**

A local MCP harness stays a small optional adapter for external coding agents. It is not the UI. Prices, funding, open interest, and news already have MCP servers.

### Key Metrics & Actions

* **Prerequisites:** None for this document. The web app and copilot already run. Harness work later adds the Python package `mcp`.
* **Breaking changes:** None in this change.
* **Primary commands:** Implement `docs/plans/README.md` in order. One plan at a time.
* **First build:** Scope model probe to the device that owns the key, add the BYOK panel, save recipes, store drawings per symbol.

### Implementation plans

The build contract is `docs/plans/`. The table further down is the product order. An agent that starts at this file and invents a task is in the wrong document.

| Order | Plan | Produces |
|---|---|---|
| 1 | `docs/plans/2026-12-14-01-cleanup.md` | Dead code gone. Behavior unchanged. |
| 2 | `docs/plans/2026-12-14-02-probe-auth.md` | Forced probe requires a verified device or the admin token. |
| 3 | `docs/plans/2026-12-14-03-byok.md` | Settings panel. Keys stay on the server. |
| 4 | `docs/plans/2026-12-14-04-recipes.md` | Named save-and-rerun of the current analysis. |
| 5 | `docs/plans/2026-12-14-05-symbol-drawings.md` | Drawings follow the symbol across timeframes. |
| 6 | `docs/plans/2026-12-14-06-preview-stop-steps.md` | Preview gate, stop, step list. |
| 7 | `docs/plans/2026-12-14-07-drawing-tools.md` | Horizontal, ray, text, measure, magnet, lock, hide. |
| 8 | `docs/plans/2026-12-14-08-compare.md` | Second pane. No second chart store. |
| 9 | `docs/plans/2026-12-14-09-server-candles.md` | Empty `closedCandles` fetches on the server. |
| 10 | `docs/plans/2026-12-14-10-layout-lang.md` | Narrow layout and `lang=vi`. |
| 11 | `docs/plans/2026-12-14-11-feedback-summary.md` | Keep/reject counts on the export. |
| 12 | `docs/plans/2026-12-14-12-harness.md` | Stdio MCP. In-app agent stays tool-free. |

Do not start autoscan, a fib drawing tool, Gann, pitchforks, Elliott pens, or a hosted MCP. They are named in the plans index as out of scope.

### Current state

Two processes, one screen. `apps/web` (Next.js 16) is a single page. The chart reads public Binance REST and WebSocket in the browser. Copilot calls go to `apps/copilot`, directly or through the Next proxy. `apps/copilot` (FastAPI, pydantic-ai) accepts OpenAI-style and Anthropic-style chat APIs, including an OpenAI-compatible router such as OmniRoute. `POST /v1/copilot/analyze` returns SSE. There is no native app, no order entry, and no exchange key.

Checked against the tree on 13 Dec 2026, with the settings and drawing gaps rechecked on 14 Dec 2026.

The agent is tool-free on purpose. OmniRoute turns a pydantic-ai tool into `tools[0].type=custom`, and the upstream gateway answers 400. Comments in `apps/copilot/src/cryptosignal_copilot/agent.py` and `apps/copilot/tests/test_agent_no_klines_tool.py` lock that. The README still says the agent may call a FastMCP `get_klines` tool. The code does not. `pyproject.toml` does not depend on `mcp`.

`prepare_analyze` builds a candidate catalog. The prompt asks for `drawing_intents` (ids) and optional quality fields. `attach_drawing_intent_validator` rejects unknown ids. A rules path can emit shapes with no model call when `step.use_llm` is false. Styles `classic` and `smc` have detectors. `elliott` and `wyckoff` are style ids with empty pattern lists.

Provider keys are env-only on the copilot host: `LLM_API_STYLE`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. The browser never reads them. The model bar already lists, searches, and selects models from `GET /v1/copilot/models`, and it can reprobe. There is no settings route and no form for a base URL or a key. One upstream is whatever the process was started with.

The user steers analysis with style, bias, horizon, and a single `requested_pattern`, plus free text and two quick buttons (triangles, head and shoulders). That intent is stored on the session. There is no named recipe.

Human drawing tools are trendline, polyline, and zone. Shape points are `{time, price}`. Chart state is keyed by `chartKey(sessionId, symbol, interval)` in `apps/web/lib/chart-state.ts`, so a new timeframe loads a different document even though the points would still land. AI shapes commit immediately. `setPreview` has no production caller, so "Vẽ lên biểu đồ" stays disabled. Giữ / Bỏ works after commit.

`POST /v1/copilot/models/probe` has no auth. POST always re-probes. There is no `?force` query. An in-process gate spaces probes by 30s. Analyze is limited per IP (default 10/minute) in process memory. `run_db_migrations_with_retry` already exists. `html lang` is `en`. The layout has no breakpoint. The analyze fetch has no `AbortController`.

Dead code that is real: nine unreferenced copilot functions (`coerce_structured_output_mode`, `history_token_estimate`, `build_rules_only_result`, `compact_candle_rows`, `gemini_supports_reasoning`, `imperative_patterns`, `coerce_agent_marker`, `get_chart_state_store`, `load_sessions_db_path`), the unimported `output_language_validate` module, a noop autoscan scheduler, tracked `.superpowers/sdd/task-1-report.md`, three unused string constants (`COPILOT_GUARDRAIL_REGIME`, `COPILOT_GUARDRAIL_CONFIDENCE`, `COPILOT_INTENT_BUDGET_FALLBACK`), and eight unused CSS variables (`--panel`, `--chart`, `--line`, `--muted`, `--dim`, `--gold`, `--green`, `--red`). `preview/node_modules` is absent.

### Web UI

**Settings panel, not a second product.** Open it from the model bar. One connection is a preset, a base URL, a style (`openai` or `anthropic`), and an API key. Presets fill the URL and stay editable:

| Preset | Style | Base URL |
|---|---|---|
| OmniRoute | openai | `http://127.0.0.1:20128/v1` (the gateway key from OmniRoute's API Keys page, not each upstream key) |
| OpenAI (ChatGPT API) | openai | `https://api.openai.com/v1` |
| Anthropic | anthropic | `https://api.anthropic.com` |
| Gemini | openai | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| DeepSeek | openai | `https://api.deepseek.com` |
| GLM | openai | `https://open.bigmodel.cn/api/paas/v4` |
| Custom | either | typed by the user |

Several connections can be enabled. The existing picker lists the union, grouped by provider, which it already knows how to do. Test calls the existing probe. Env `LLM_*` remains the fallback when no connection is saved, so a current deploy keeps working.

Keys are posted once to the copilot and stored next to sessions, scoped by the device cookie those routes already use. A later GET returns preset, host, and the last four characters. The browser does not keep the key. This is the OmniRoute providers screen cut down to the fields this app already speaks. It does not copy OmniRoute's 255-provider catalog, OAuth, cookie login, or auto-fallback. A user who wants that router adds one OmniRoute connection.

**Recipes are the short path from intent to a repeatable drawing.** A recipe stores a name, the current style, bias, horizon, pattern id, and the prompt text. Save sits on the copilot panel. Clicking a recipe fills those fields and runs analyze on whatever symbol is open. Geometry is computed again for that symbol. Copying price levels from BTC onto ETH is the wrong reuse. The first slice uses the singular `requested_pattern` that already exists. A later field, `pattern_ids`, lets one recipe ask for several families in one run. `elliott` and `wyckoff` stay empty until they have detectors. Research text is the prompt the user already types. It does not add a news client.

**Drawings follow the symbol.** TradingView keeps drawings on the symbol, then filters them with a per-object interval visibility setting, and can sync the same symbol across charts in a layout or across layouts. This app already has time/price points, so the storage key should drop `interval`. Default visibility is every timeframe. A per-shape interval set is the opt-out, matching TradingView's Visibility tab. Two panes of the same symbol then share one drawing set, which is TradingView's "sync in layout" for this UI. Two symbols keep two sets. A second chart pane is the compare view. Global sync across sessions stays off.

Human tools stay on Lightweight Charts. The common TradingView groups are trend tools, fib, geometric shapes, annotations, pattern pens, and measure, plus magnet, lock, hide, and favorites. The first slice after the key change is horizontal line, ray, text, price measure, and magnet-to-OHLC, as constraints on the three kinds we have. Parallel channel and a fib retracement tool come after that. Gann, pitchforks, Elliott pens, brushes, emojis, and long/short position tools stay off. Embedding the TradingView Charting Library stays off.

### Harness verdict

**Viable as a local read-only stdio adapter. The web panel above is how users connect models. The harness is how Claude Code, Cursor, or Codex call the same candidate catalog.**

TradingView AI Copilot, TrendSpider Sidekick, and LuxAlgo (`https://mcp.luxalgo.com/mcp`) already draw on their own canvases. CoinGecko, CCXT, Dune, Nansen, Santiment, DefiLlama, and Binance already serve market data over MCP. The open slot is still id-and-validate geometry.

Smallest harness, effort **S**: one FastMCP stdio module, dependency `mcp`, three tools over `fetch_klines`, `build_candidate_catalog`, and `filter_preview_details`, one `SKILL.md`, one test per tool. The in-app agent stays tool-free. Leave `analyze` off the server so a tool does not hide a second model call. Do this after the web path, not before it.

Risks stay: read-only tools, no order keys, numeric tool results so market text cannot inject instructions, weak models keep using the in-app id picker, and a hosted MCP waits on the same device-or-admin gate as probe.

### Prioritized features

**S** is a deletion or one module over existing functions. **M** changes one API or layout contract. **L** is a new subsystem. Order is the build order.

| # | Effort | Area | Work |
|---|--------|------|------|
| 1 | S | Backend | Scope `POST /v1/copilot/models/probe` to the device cookie, or require `COPILOT_ADMIN_TOKEN`. Probe will spend user keys once BYOK exists. Keep the in-process 30s gap. |
| 2 | M | UI, backend | BYOK settings panel on the model bar. Presets in the table above, server-side keys, last-four on read, existing picker shows enabled connections. Env `LLM_*` stays the fallback. |
| 3 | S | UI, backend | Named recipes: save and rerun style, bias, horizon, `requested_pattern`, and the prompt. Not tied to a symbol. |
| 4 | M | UI, backend | Key chart drawings by session and symbol. Points stay `{time, price}`. Add per-shape interval visibility, default all timeframes. |
| 5 | S | UI | On the `shapes` event, call `setPreview`. "Vẽ lên biểu đồ" runs `commitPreview`. Giữ / Bỏ stays on committed shapes. |
| 6 | S | Backend, UI | Delete the nine unused functions, `output_language_validate`, the noop autoscan scheduler, and the tracked `.superpowers` report. Delete the three dead strings and eight unused CSS variables. Fix the README. |
| 7 | M | UI | Common drawing slice: horizontal line, ray, text, price measure, magnet to OHLC, lock, hide. Favorites for the tools that exist. |
| 8 | M | UI | A second chart pane for compare. Same symbol shares the drawing set from item 4. A different symbol loads its own set. |
| 9 | M | UI, backend | `pattern_ids` on a recipe so one run asks for several pattern families. |
| 10 | S | UI | Stop control via `AbortController` on the analyze fetch. |
| 11 | S | UI | A step list from the SSE events the client already handles. |
| 12 | S | Harness | The stdio server in the verdict. External agents only. |
| 13 | M | Backend | `/analyze` can load the primary window with `fetch_klines`. Client candles stay an override. Higher-timeframe fetch already works. |
| 14 | M | UI | Narrow width stacks the chart over the copilot and collapses the control block. Set `html lang` to `vi` and translate the remaining English chrome. |
| 15 | S | Backend | A keep/reject summary on the existing feedback export. |
| 16 | L | Backend | A real autoscan, after item 13. Today's scheduler only ticks. |
| 17 | L | UI | Parallel channel and a fib retracement drawing tool. |

**Off the list.** Migration retry is shipped. `preview/node_modules` is absent. In-app funding, open interest, and news clients duplicate the data MCPs. Order tools contradict the product boundary. A durable multi-process rate limiter is a hosting problem. OmniRoute's provider catalog, OAuth, and cookie login stay in OmniRoute. Gann, pitchforks, Elliott pens, brushes, emojis, long/short position tools, and the TradingView Charting Library stay out. Global drawing sync across sessions stays out.

The nine files in `apps/web/scripts/` other than `capture:chart-ai` have no package script. Delete one only when no doc still runs it by path. That check can ride with item 6.

### Sources

Read 13 Dec 2026, UI and drawing sources added 14 Dec 2026.

* OmniRoute providers (BYOK, API key, test connection): https://github.com/cheaper-inference/OmniRoute/blob/main/docs/getting-started/PROVIDERS-GUIDE.md
* OmniRoute provider ids, including `deepseek`, `gemini`, `glm`: https://github.com/diegosouzapw/OmniRoute/blob/release/v3.8.53/docs/reference/PROVIDER_REFERENCE.md
* Gemini OpenAI-compatible base URL: https://aistudio.google.com/docs/openai
* TradingView drawing tools: https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/
* Charting Library drawings list: https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List/
* Drawing sync across charts and layouts: https://www.tradingview.com/support/solutions/43000692404-layouts-charts-drawings-indicators-and-their-interaction/
* Interval visibility: https://www.tradingview.com/support/solutions/43000484410-how-to-set-drawing-visibility-on-different-intervals/
* Agent Skills spec: https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx
* CCXT MCP: https://docs.ccxt.com/docs/mcp
* CoinGecko MCP: https://docs.coingecko.com/ai-integration/mcp-server
* TradingView MCP: https://www.tradingview.com/mcp/docs/
* TradingView AI Copilot: https://www.tradingview.com/support/solutions/43000795131-getting-started-with-ai-copilot/
* Dune MCP: https://docs.dune.com/docs/agents/mcp
* Nansen MCP: https://docs.nansen.ai/mcp/connecting
* Santiment MCP: https://academy.santiment.net/mcp-connector/
* DefiLlama MCP: https://defillama.com/mcp
* Binance MCP: https://developers.binance.com/en/docs/agent-native/mcp-server
* LuxAlgo MCP: https://mcp.luxalgo.com/
* TrendSpider Sidekick: https://trendspider.com/product/sidekick-ai-trading-assistant/
