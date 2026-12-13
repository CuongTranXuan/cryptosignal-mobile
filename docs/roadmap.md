# CryptoSignal roadmap

### BLUF

**CryptoSignal is a browser research terminal plus a FastAPI copilot. A model-agnostic harness is viable as a small local MCP in front of the existing candidate catalog, and a poor bet as another market-data server.**

The app already computes pattern, smart-money, and fib candidates and lets the model pick ids. That split is the product. Prices, funding, open interest, and news already have MCP servers.

### Key Metrics & Actions

* **Prerequisites:** None for this document. Harness work later adds the Python package `mcp` and keeps the in-app agent tool-free.
* **Breaking changes:** None.
* **Primary commands:** None. This change is `docs/roadmap.md` only.
* **First build:** Authenticate model probe, gate AI drawings on the existing preview button, delete confirmed dead code, then add the stdio harness.

### Current state

Two processes, one screen. `apps/web` (Next.js 16) is a single page. The chart reads public Binance REST and WebSocket in the browser. Copilot calls go to `apps/copilot`, directly or through the Next proxy. `apps/copilot` (FastAPI, pydantic-ai) accepts OpenAI-style and Anthropic-style chat APIs, including an OpenAI-compatible router such as OmniRoute. `POST /v1/copilot/analyze` returns SSE. There is no native app, no order entry, and no exchange key.

Checked against the tree on 13 Dec 2026.

The agent is tool-free on purpose. OmniRoute turns a pydantic-ai tool into `tools[0].type=custom`, and the upstream gateway answers 400. Comments in `apps/copilot/src/cryptosignal_copilot/agent.py` and `apps/copilot/tests/test_agent_no_klines_tool.py` lock that. The README still says the agent may call a FastMCP `get_klines` tool. The code does not. `pyproject.toml` does not depend on `mcp`.

`prepare_analyze` builds a candidate catalog. The prompt asks for `drawing_intents` (ids) and optional quality fields. `attach_drawing_intent_validator` rejects unknown ids. The schema is an open id string with a regex, checked against the catalog after the call. A rules path can emit shapes with no model call when `step.use_llm` is false.

`POST /v1/copilot/analyze` requires client `closedCandles`. The server fetches higher-timeframe klines itself via `fetch_klines`.

`POST /v1/copilot/models/probe` has no auth. POST always re-probes (`force=True` in the handler). There is no `?force` query. An in-process gate spaces probes by `COPILOT_MODEL_PROBE_REFRESH_MIN_INTERVAL_S` (default 30s). Analyze is limited per IP (default 10/minute) in process memory. Feedback export is the route that already accepts `Authorization: Bearer` plus `COPILOT_ADMIN_TOKEN`. `run_db_migrations_with_retry` already exists. Funding, open interest, and news clients do not.

AI `shapes` events are stored as committed drawings. `setPreview` has no production caller, so the "Vẽ lên biểu đồ" button (`commitPreview`) stays disabled. Giữ / Bỏ on committed agent shapes does call the feedback API.

`html lang` is `en`. Copilot copy is mostly Vietnamese. The draw toolbar, feed badge, and document title are still English. The layout has no `@media` query and no Tailwind breakpoint. Copilot controls render in full. The analyze `fetch` has no `AbortController`. The panel shows elapsed time. The client already handles SSE events `meta`, `regime`, `analysis`, `text`, `shapes`, `markers`, `extendRange`, `skipped`, `error`, and `done`.

Dead code that is real:

* Nine unreferenced functions: `coerce_structured_output_mode`, `history_token_estimate`, `build_rules_only_result`, `compact_candle_rows`, `gemini_supports_reasoning`, `imperative_patterns`, `coerce_agent_marker`, `get_chart_state_store`, `load_sessions_db_path`. The module `output_language_validate` has no production importer.
* `autoscan/scheduler.py` starts a task that ticks and returns.
* `.superpowers/sdd/task-1-report.md` is tracked. `docs/superpowers/` is gitignored, and the README links a spec under that ignored path.
* Three constants in `apps/web/lib/copilot-strings.ts` are unused even inside the file: `COPILOT_GUARDRAIL_REGIME`, `COPILOT_GUARDRAIL_CONFIDENCE`, `COPILOT_INTENT_BUDGET_FALLBACK`. Four more have no importer and are used inside that file, so they stay: `COPILOT_VIETNAMESE_OUTPUT_INSTRUCTION`, `COPILOT_ROLE_USER`, `COPILOT_ROLE_AGENT`, `COPILOT_ERROR_CONTEXT_LENGTH`.
* Eight of ten color variables in `apps/web/app/globals.css` are never read: `--panel`, `--chart`, `--line`, `--muted`, `--dim`, `--gold`, `--green`, `--red`. `--bg` and `--text` are used.
* `preview/node_modules` is absent. `capture:chart-ai` is a package script. The other nine files in `apps/web/scripts/` are not.

Claims that miss the code: a `?force` query, a missing migration retry, a tracked `preview/node_modules`, `lang=vi`, and wrapper names `get_candles`, `list_pattern_candidates`, `validate_shapes`, and `analyze`. The live names are `fetch_klines`, `build_candidate_catalog`, `filter_preview_details`, and the `prepare_analyze` plus `PydanticAiRunner.run` pipeline.

### Harness verdict

**Viable. Ship a local read-only stdio server and one skill. Leave market data and chart canvases to the products that already sell them.**

TradingView AI Copilot draws levels, patterns, and fib on Supercharts (paid add-on, web and desktop). TrendSpider Sidekick annotates TrendSpider charts. LuxAlgo exposes Vela and Quant through `https://mcp.luxalgo.com/mcp`, including a live chart inside ChatGPT. Those products own the canvas.

Data MCP is already official and crowded. CoinGecko serves a keyless server at `https://mcp.api.coingecko.com/mcp`. CCXT ships `npx -y ccxt-mcp` for public OHLCV on 100+ exchanges, plus a `SKILL.md`. Dune, Nansen, Santiment, and DefiLlama serve on-chain, social, and DeFi series over streamable HTTP with OAuth or an API key. Binance's MCP reads market data and can trade inside an agentic sub-account. CCXT can trade once an account sets `trading`. DefiLlama's own setup is a skill that points an agent at `https://mcp.defillama.com/mcp`. The Agent Skills spec (`SKILL.md` with `name` and `description`) is what Claude Code, Cursor, and Codex already load. Remote HTTPS plus OAuth is how ChatGPT and Claude connectors attach.

The open slot is the step those servers skip. This repo computes geometry, and the model is only allowed to return ids. A generic agent that reads OHLCV and invents coordinates will miss swings and stamp times that are not on the window. `filter_preview_details` is the guard. The wedge is that drawing discipline, callable from our Lightweight Charts terminal and from any MCP client.

**Smallest design.** One stdio FastMCP module. One new dependency, `mcp`. Three tools over functions that already exist:

1. `get_klines` wraps `fetch_klines` (public Binance). The skill tells the agent to prefer CCXT or CoinGecko when those servers are already connected. This tool is the Binance path and the fallback.
2. `list_pattern_candidates` wraps `build_candidate_catalog`. It returns ids, geometry, and the rule-picked shapes. A client can draw with no model.
3. `validate_shapes` wraps `filter_preview_details` and returns the shapes that sit on the candle window.

One `SKILL.md` (agentskills.io): fetch candles, list candidates, keep ids, validate, draw only the validated set. One pytest per tool, with HTTP mocked. The in-app `Agent(...)` stays free of `@agent.tool_plain`. The OmniRoute 400 is a gateway bug on that in-app path. Cursor, Claude Code, and Codex call MCP tools themselves and never send those tools through OmniRoute.

Leave `analyze` off the server. It needs `LLM_API_KEY`, the SSE pipeline, and a model. A tool that calls the LLM stacks a second model hop on a client that is already a model.

**Effort: S.** One module, one skill, three tests, no new detector.

**Risks.**

* **Security.** Read-only public candles and derived geometry. Tool arguments carry symbols and intervals, never keys. The skill leaves CCXT trading and Binance order tools off. stdio has no socket. A later hosted server needs a bearer token or OAuth before it binds. `POST /v1/copilot/models/probe` is the local reminder: a force refresh with no credential.
* **Prompt injection.** v1 results are numbers and ids. News and social posts stay out of these tools. Santiment and similar servers return text. When the skill names them, it says that text is data and is not a new instruction.
* **Weak models.** The in-app path is the one built for them: structured output, id checks, `ModelRetry`, and a no-LLM rules branch. The harness needs a client that actually issues tool calls. Three tools, and an error body that echoes valid ids, is the whole mitigation. A tiny model with no tool support should keep using the app, where the server picks candidates and the model only returns ids.
* **Latency.** One Binance GET and local catalog work. An `analyze` tool would wait on the provider as well.
* **Remote auth.** Hosted MCP is how ChatGPT apps attach (LuxAlgo, TradingView, Nansen, Dune, DefiLlama). It is a later L item: streamable HTTP, the same admin token or OAuth, and a limit stored in the database the app already has. Anonymous listeners stay off the list.

### Prioritized features

**S** is a deletion or one module over existing functions. **M** changes one API or layout contract. **L** is a new subsystem. Order is the build order. Backend, UI, and harness are one list.

| # | Effort | Area | Work |
|---|--------|------|------|
| 1 | S | Backend | Require `COPILOT_ADMIN_TOKEN` on `POST /v1/copilot/models/probe`. Feedback export already knows this token. Keep the in-process 30s probe gap and the analyze IP limit. |
| 2 | S | UI | On the `shapes` event, call `setPreview`. The existing "Vẽ lên biểu đồ" button runs `commitPreview`. Giữ / Bỏ stays on committed shapes. |
| 3 | S | Backend, UI | Delete the nine unused functions, the unimported `output_language_validate` module, the noop autoscan scheduler, and tracked `.superpowers/sdd/task-1-report.md`. Delete the three dead string constants and the eight unused CSS variables. Point the README at the real agent (no tools, no MCP) and at a spec path that is actually in git. |
| 4 | S | Harness | The stdio server, skill, and tests in the verdict above. |
| 5 | S | UI | A stop control. Pass an `AbortController` signal into the analyze `fetch`. `inFlight` already disables send. |
| 6 | S | UI | A step list rendered from the SSE events the client already handles. No new event names. |
| 7 | M | Backend | `POST /v1/copilot/analyze` loads the primary window with `fetch_klines`. Client-supplied candles can stay as an override. Higher-timeframe fetch already works this way. |
| 8 | M | UI | At a narrow width, stack the chart over the copilot and collapse the control block. Set `html lang` to `vi` and replace the remaining English chrome (toolbar, feed badge, title). There is no native app to build. |
| 9 | S | Backend | A keep/reject summary on the existing feedback export. |
| 10 | L | Backend | A real autoscan, after item 7. Today's scheduler only ticks. |
| 11 | L | UI, harness | Provider and playbook screens, after item 4 is used. Hosted HTTP MCP, if it happens, waits on the auth in the risks section. |

**Off the list.** Migration retry is shipped. `preview/node_modules` is absent. In-app funding, open interest, and news clients duplicate CoinGecko, CCXT, DefiLlama, Santiment, Nansen, and Dune. A durable multi-process rate limiter is a hosting problem, and hosting is out of scope. Order tools contradict the product boundary (public data, no trading).

The nine files in `apps/web/scripts/` other than `capture:chart-ai` have no package script. Delete one only when no doc still runs it by path. That check can ride with item 3.

### Sources

Read 13 Dec 2026.

* Agent Skills spec: https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx
* CCXT MCP: https://docs.ccxt.com/docs/mcp and https://github.com/ccxt/ccxt/blob/master/.claude/skills/ccxt-mcp/SKILL.md
* CoinGecko MCP: https://docs.coingecko.com/ai-integration/mcp-server
* TradingView MCP: https://www.tradingview.com/mcp/docs/
* TradingView AI Copilot: https://www.tradingview.com/support/solutions/43000795131-getting-started-with-ai-copilot/
* Dune MCP: https://docs.dune.com/docs/agents/mcp
* Nansen MCP: https://docs.nansen.ai/mcp/connecting
* Santiment MCP: https://academy.santiment.net/mcp-connector/
* DefiLlama MCP: https://defillama.com/mcp
* Binance MCP: https://developers.binance.com/en/docs/agent-native/mcp-server
* LuxAlgo MCP and Quant: https://mcp.luxalgo.com/ and https://docs.luxalgo.com/platform/quant/ai-assistants
* TrendSpider Sidekick: https://trendspider.com/product/sidekick-ai-trading-assistant/

A 28 Nov 2026 survey of 17 crypto MCP servers, written by a vendor (Aperiodic), lists DefiLlama `get_open_interest` beside the servers above: https://aperiodic.io/compare/mcp-servers
