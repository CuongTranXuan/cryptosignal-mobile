import { expect, test } from "vitest";
import { chartKey } from "../lib/chart-state";

test("chart key ignores timeframe", () => {
  const a = chartKey("s1", "btcusdt");
  const b = chartKey("s1", "BTCUSDT");
  expect(a).toBe("s1|BTCUSDT");
  expect(b).toBe(a);
});