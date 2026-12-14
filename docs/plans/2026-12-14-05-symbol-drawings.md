# Symbol-scoped drawings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Changing timeframe keeps the drawings. A drawing can be hidden on some timeframes.

**Architecture:** `chart_states` stays. The unique key is still `(session_id, symbol, interval)`. The symbol-level document is the row whose `interval` is `*`. Points stay `{time, price}`. Old per-interval rows are read once to fill a missing `*` row and are not deleted.

**Tech Stack:** `ChartStateStore` in `apps/copilot/src/cryptosignal_copilot/chart_state.py`, `chartKey` in `apps/web/lib/chart-state.ts`.

## Global Constraints

`docs/plans/README.md`. Also:

- Constant `ALL_INTERVALS = "*"` in both `chart_state.py` and `apps/web/lib/chart-state.ts`. Do not put `*` in the `Interval` enum used by live candle requests.
- Do not drop the `interval` column and do not edit the unique constraint.
- Do not delete old rows.
- Each shape still has its own `interval` field (the timeframe it was drawn on). That field is not the storage key.
- `show_on: list[Interval] | None = None` means visible on every timeframe. A non-null list is the only timeframes that show it.

## File map

- Modify: `apps/copilot/src/cryptosignal_copilot/chart_state.py`
- Modify: `apps/copilot/src/cryptosignal_copilot/schema.py` (`PatternShape.show_on`)
- Modify: `apps/web/lib/chart-state.ts`, `apps/web/lib/chart-history.ts`, `apps/web/lib/pattern-shape.ts`
- Modify: `apps/web/components/chart-history-bar.tsx`
- Modify: the overlay that renders shapes (the component that maps `useShapeStore` onto the chart)
- Test: `apps/copilot/tests/test_chart_state_symbol_scope.py`
- Test: `apps/web/tests/chart-key.test.ts`

### Task 1: Server reads and writes the `*` row

**Interfaces:**
- Consumes: `ChartStateStore.get`, `put`, `delete` (existing signatures take `interval: str`)
- Produces: callers that want the symbol document pass `interval="*"`. `get` when `interval=="*"` and no `*` row exists merges older rows, writes the `*` row, and returns it.

Merge rule: load every row for that `session_id` and `symbol` except `*`. Sort by `updated_at` ascending. Walk shapes. The same shape `id` keeps the copy from the later row. Same for markers. `revision` of the new row is 1. `analyzed_at` is the max of the source rows. If there are no old rows, return the same miss `get` returns today.

- [ ] **Step 1: Write the failing test**

Insert two `ChartStateRow` values for one session and `BTCUSDT`, intervals `1h` and `4h`, different `updated_at`, one shared shape id with different prices, plus one unique shape each. Call `get(..., interval="*")`. Assert both unique ids are present, the shared id has the price from the newer row, and a second `get` does not create a second `*` row. Assert the `1h` and `4h` rows still exist.

- [ ] **Step 2: Run it**

Run: `cd apps/copilot && python -m pytest tests/test_chart_state_symbol_scope.py -q`

Expected: FAIL.

- [ ] **Step 3: Implement the merge inside `get`**

Only when `interval == "*"`. `put` and `delete` with `interval="*"` use the existing `_row` lookup. Do not merge on `put`.

Add `show_on` to `PatternShape` as `list[Interval] | None = None`. `extra` stays `forbid`.

- [ ] **Step 4: Run chart-state tests**

Run: `cd apps/copilot && python -m pytest tests/test_chart_state_symbol_scope.py -q`

Expected: PASS. Then `python -m pytest -q`.

- [ ] **Step 5: Commit**

```bash
git add apps/copilot
git commit -m "feat: keep one drawing document per symbol"
```

### Task 2: Client key drops the timeframe

**Interfaces:**
- Consumes: `ALL_INTERVALS = "*"` and `show_on` from Task 1
- Produces: `export function chartKey(sessionId: string, symbol: string): string` returning `` `${sessionId}|${symbol.toUpperCase()}` ``. Every current caller passes `interval` and must stop. Call sites on 14 Dec 2026: `chart-history.ts` (the key helper and `switchChart`), `chart-state.ts` (three internal calls), `chart-history-bar.tsx`.

The PUT body still goes to the charts API. Send `interval: "*"` on that request. Grep the client chart API for the path segment. Keep the path the server already has. Do not invent `/charts/symbol`.

- [ ] **Step 1: Write the failing test**

```ts
import { chartKey } from "../lib/chart-state";

test("chart key ignores timeframe", () => {
  const a = chartKey("s1", "btcusdt");
  const b = chartKey("s1", "BTCUSDT");
  expect(a).toBe("s1|BTCUSDT");
  expect(b).toBe(a);
});
```

- [ ] **Step 2: Run it**

Run: `cd apps/web && pnpm exec vitest run tests/chart-key.test.ts`

Expected: FAIL (the function still requires `interval`).

- [ ] **Step 3: Update callers and the overlay**

`switchChart` still sets the live interval on the candle feed. It loads `chartKey(sessionId, symbol)` and does not include the interval in that key.

`chart-history-bar.tsx` lists symbols. One chip per symbol. The chip switches symbol and leaves the current interval alone.

Add `show_on` to `PatternShapeSchema` as `z.array(z.enum(INTERVALS)).nullable().optional()`. The overlay skips a shape when `show_on` is a non-empty array and the live interval is not in it. `null`, missing, and `[]` mean show it. Filtering is at render time. The saved document still contains the shape.

- [ ] **Step 4: Run web tests**

Run: `cd apps/web && pnpm test`

Expected: PASS. Fix call-site type errors from the `chartKey` signature change. Do not add a default `interval` argument to keep old calls compiling.

- [ ] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat: load drawings by symbol across timeframes"
```
