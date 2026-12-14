# Feedback summary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The feedback export includes how many rows were kept and how many were rejected.

**Architecture:** `FeedbackStore.export_rows` already returns the rows for an owner. Count them in that function's caller or in a new method on the same class. Do not add a table.

**Tech Stack:** `apps/copilot/src/cryptosignal_copilot/feedback_store.py`, `GET /v1/copilot/feedback/export` in `app.py`.

## Global Constraints

`docs/plans/README.md`. The export's auth stays as it is (admin bearer or `verified_device`). Do not add a dashboard page.

## File map

- Modify: `feedback_store.py`, `app.py`
- Test: `apps/copilot/tests/test_feedback_export.py`

### Task 1: Counts next to the rows

**Interfaces:**
- Consumes: `export_rows`
- Produces: the JSON gains `summary: {"keep": int, "reject": int, "other": int}` beside the existing `rows` key. `keep` counts `action == "keep"`. `reject` counts `action == "reject"`. Anything else increments `other`. Existing clients that read `rows` still work.

- [ ] **Step 1: Extend the export test**

Read `test_feedback_export.py`. Add rows with actions `keep`, `keep`, `reject`. Assert `body["summary"] == {"keep": 2, "reject": 1, "other": 0}` and `body["rows"]` is still present.

- [ ] **Step 2: Run it**

Run: `cd apps/copilot && python -m pytest tests/test_feedback_export.py -q`

Expected: FAIL on `summary`.

- [ ] **Step 3: Add the counts**

```python
def summarize(rows: list[dict]) -> dict[str, int]:
    keep = sum(1 for row in rows if row.get("action") == "keep")
    reject = sum(1 for row in rows if row.get("action") == "reject")
    return {"keep": keep, "reject": reject, "other": len(rows) - keep - reject}
```

Call it in the export handler on the same list that is returned. Do not run a second query.

- [ ] **Step 4: Run the file**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/copilot/src/cryptosignal_copilot/feedback_store.py apps/copilot/src/cryptosignal_copilot/app.py apps/copilot/tests/test_feedback_export.py
git commit -m "feat: add keep and reject counts to the feedback export"
```

If `summarize` fits in `app.py` in five lines, put it there and do not export it from the store. The test hits the HTTP response, not the helper's module path.
