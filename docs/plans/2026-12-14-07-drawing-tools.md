# Drawing tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the common drawing actions that fit the current three kinds, plus text, without a new chart library.

**Architecture:** Horizontal line and ray are trendlines. `extend` says how the line is painted. Text is a new `kind`. Measure is not saved. Magnet snaps a point to candle OHLC before it is stored. Lock and hide are booleans on the shape.

**Tech Stack:** `Kind` in `schema.py`, `PatternShapeSchema` in `pattern-shape.ts`, `draw-tool-store.ts`, `human-draw.ts`, `draw-toolbar.tsx`, the shape overlay.

## Global Constraints

`docs/plans/README.md`. Also:

- Do not add fib, channel, pitchfork, Gann, brush, emoji, or position tools.
- Do not add a drawing-template (color preset) system.
- Measure shapes are not written to the chart document.
- `Kind` becomes `Literal["trendline", "polyline", "zone", "text"]` on the server and the same four strings on the client. Both change in Task 2, together.

New optional fields on `PatternShape` (defaults, so old documents still parse):

```python
extend: Literal["none", "right", "both"] | None = None
label: str | None = None
locked: bool = False
hidden: bool = False
```

Mirror them on the zod object. `.strict()` stays.

## File map

- Modify: `apps/copilot/src/cryptosignal_copilot/schema.py`
- Modify: `apps/web/lib/pattern-shape.ts`
- Modify: `apps/web/lib/stores/draw-tool-store.ts`
- Modify: `apps/web/lib/human-draw.ts`
- Modify: `apps/web/components/draw-toolbar.tsx`
- Modify: the overlay component that paints and drags shapes
- Test: `apps/web/tests/human-draw.test.ts` (extend if present, else create)
- Test: `apps/copilot/tests/test_shape_fields.py`

### Task 1: Horizontal line, ray, magnet, lock, hide

**Interfaces:**
- Consumes: trendline still has exactly 2 points
- Produces: tool ids `"none" | "trendline" | "hline" | "ray" | "polyline" | "zone"`. `hline` saves a trendline whose two prices are equal and `extend` is `"both"`. `ray` saves a trendline with `extend` `"right"`. A trendline with `extend` null or `"none"` paints as it does today.

Magnet: the draw handler, before `buildHumanShape`, snaps `price` to the nearest of open, high, low, close of the candle whose time is nearest the click. Snap is off unless the toolbar toggle is on. The toggle is component state, default off. It is not a saved shape field.

`locked` true: the overlay ignores pointer moves for that shape. `hidden` true: the overlay does not paint it. Both are toggles in the existing select-mode actions next to delete. Hidden shapes stay in the document and in the patterns table.

- [ ] **Step 1: Write the failing human-draw test**

```ts
test("horizontal line is a trendline with equal prices", () => {
  const shape = buildHumanShape({
    tool: "hline",
    points: [
      { time: 1, price: 10 },
      { time: 2, price: 12 },
    ],
    symbol: "BTCUSDT",
    interval: "1h",
  });
  expect(shape?.kind).toBe("trendline");
  expect(shape?.points[0].price).toBe(shape?.points[1].price);
  expect(shape?.extend).toBe("both");
});
```

`buildHumanShape` takes that object. `DrawTool` in `apps/web/lib/stores/draw-tool-store.ts` gains `"hline" | "ray" | "text"`. `"measure"` is toolbar state only and is not a `DrawTool` value passed to `buildHumanShape`.

- [ ] **Step 2: Run it**

Run: `cd apps/web && pnpm exec vitest run tests/human-draw.test.ts`

Expected: FAIL.

- [ ] **Step 3: Implement fields, tools, snap, lock, hide**

Server test in `test_shape_fields.py`: a `PatternShape` with `extend="both"`, `locked=True`, `hidden=True` validates, and a document without those keys still validates.

Paint `extend="both"` as a line across the plot, `extend="right"` as a line from the first point through the second and onward. Keep the two stored points. Do not invent extra points at save time.

Magnet uses the candle list the chart already has in memory. Do not fetch candles for it.

- [ ] **Step 4: Run both suites' new tests, then `pnpm test` and `pytest -q`**

- [ ] **Step 5: Commit**

```bash
git add apps/copilot/src/cryptosignal_copilot/schema.py apps/copilot/tests/test_shape_fields.py apps/web
git commit -m "feat: add horizontal line, ray, magnet, lock, and hide"
```

### Task 2: Text and measure

**Interfaces:**
- Consumes: `Kind` including `"text"`
- Produces: tool id `"text"`. A text shape has one point, `kind="text"`, and a non-empty `label`. The geometry validator allows one point only for `text`. Measure is a local rubber-band in the overlay that shows the price delta and is discarded on mouseup.

- [ ] **Step 1: Write the failing tests**

Client: `buildHumanShape("text", ...)` yields `kind: "text"` and the label that was passed. Server: `PatternShape` with `kind="text"`, one point, and `label="Hỗ trợ"` validates. `kind="text"` with two points raises.

- [ ] **Step 2: Run them**

Expected: FAIL.

- [ ] **Step 3: Implement**

Toolbar label `Chữ` and `Đo`. Text prompts with `window.prompt` is forbidden. Use a one-line input in the toolbar that is required before the click is accepted. Empty label does not create a shape.

Measure reads the two drag prices, renders a transient label, and does not call `addCommitted`.

- [ ] **Step 4: Run `pnpm test` and the server shape test**

- [ ] **Step 5: Commit**

```bash
git add apps/copilot apps/web
git commit -m "feat: add text notes and an unsaved measure drag"
```
