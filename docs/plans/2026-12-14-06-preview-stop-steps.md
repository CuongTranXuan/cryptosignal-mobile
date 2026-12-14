# Preview, stop, and steps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI shapes wait for "Vẽ lên biểu đồ". The user can abort the analyze fetch. The panel lists the SSE events it already handles.

**Architecture:** `setPreview` and `commitPreview` already exist on the shape store. The analyze `fetch` in `use-copilot.ts` gets an `AbortController`. The step list is a render of event names the `handleEvent` switch already has. No new SSE event.

**Tech Stack:** Vitest, `apps/web/lib/use-copilot.ts`, `apps/web/lib/stores/shape-store.ts`.

## Global Constraints

`docs/plans/README.md`. Do not change server SSE event names. Do not add a tool trace. The agent has no tools.

## File map

- Modify: `apps/web/lib/use-copilot.ts` (shapes branch around the `replaceAgentShapes` call, and the `fetch` around line 767)
- Modify: `apps/web/components/copilot-panel.tsx` (the draw button and a stop button)
- Create: `apps/web/components/copilot-step-list.tsx`
- Test: `apps/web/tests/use-copilot.test.ts` (extend, do not fork)

### Task 1: Shapes go to preview

**Interfaces:**
- Consumes: `setPreview(shapes)` on the shape store
- Produces: the `shapes` SSE branch calls `setPreview` and does not call `replaceAgentShapes`. `commitPreview` stays the draw button's handler.

- [ ] **Step 1: Change the existing assertion**

In `use-copilot.test.ts`, the test that expects agent shapes to be committed after a `shapes` event must expect them in preview (`status` preview or the store's preview list) and absent from committed. Read the test before editing. Keep its fixture.

- [ ] **Step 2: Run it**

Run: `cd apps/web && pnpm exec vitest run tests/use-copilot.test.ts`

Expected: FAIL.

- [ ] **Step 3: Call `setPreview`**

Replace the `replaceAgentShapes(valid)` call in the `shapes` handler with `setPreview(valid)`. Leave validation and `filterShapesToClosedTimes` as they are. The draw button already calls `commitPreview` and is disabled when the preview list is empty. Do not add a second button.

- [ ] **Step 4: Run the test**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/use-copilot.ts apps/web/tests/use-copilot.test.ts
git commit -m "fix: preview AI shapes before committing them"
```

### Task 2: Stop aborts the fetch

**Interfaces:**
- Consumes: the `fetch` in `use-copilot.ts`
- Produces: `stop()` on the copilot hook. A `Dừng` button is visible only while `inFlight` is true. Clicking it aborts the controller and clears `inFlight`.

- [ ] **Step 1: Write the failing test**

Start a fetch whose response never completes (a hanging `ReadableStream` or a deferred promise). Click stop. Assert the `fetch` `init.signal` aborted and `inFlight` is false. Assert a second send can start.

- [ ] **Step 2: Run it**

Expected: FAIL.

- [ ] **Step 3: Implement**

Create the `AbortController` next to the request. Pass `signal` into `fetch`. Abort on `stop()`. An `AbortError` is not an error banner. Other errors still use the existing error path. Do not abort on unmount unless the hook already cleans up in-flight work. If it does not, abort in the effect cleanup too.

- [ ] **Step 4: Run `tests/use-copilot.test.ts`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/lib/use-copilot.ts apps/web/components/copilot-panel.tsx apps/web/tests/use-copilot.test.ts
git commit -m "feat: stop an in-flight analyze request"
```

### Task 3: Step list from existing events

**Interfaces:**
- Consumes: the event names `meta`, `regime`, `analysis`, `text`, `shapes`, `markers`, `extendRange`, `skipped`, `error`, `done`
- Produces: `CopilotStepList` rendered above the messages while a run is in flight or just finished. Labels are Vietnamese and fixed in the component:

```ts
const STEP_LABEL: Record<string, string> = {
  meta: "Đã nhận cửa sổ",
  regime: "Chế độ",
  analysis: "Phân tích",
  text: "Tóm tắt",
  shapes: "Hình",
  markers: "Mốc",
  extendRange: "Thêm nến",
  skipped: "Bỏ qua",
  error: "Lỗi",
  done: "Xong",
};
```

Unknown events are ignored. Do not append a row for every `text` delta. One row per event name per run, in first-seen order.

- [ ] **Step 1: Write the failing test**

Feed `regime` then two `text` deltas then `done`. Assert the list text is `Chế độ`, `Tóm tắt`, `Xong` once each.

- [ ] **Step 2: Run it**

Expected: FAIL.

- [ ] **Step 3: Record the first sighting in the hook and render the list**

A `string[]` reset when a send starts. Do not store payloads.

- [ ] **Step 4: Run web tests**

Run: `cd apps/web && pnpm test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat: show analyze steps from existing SSE events"
```
