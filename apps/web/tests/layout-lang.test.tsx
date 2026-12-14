import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopilotPanel } from "../components/copilot-panel";
import { createCopilotApi, resetCopilotApiMockSessionsForTests } from "../lib/copilot-api";
import { clearCopilotModelsCache } from "../lib/copilot-models-cache";
import { useAiStore } from "../lib/stores/ai-store";
import { useChartStore } from "../lib/stores/chart-store";
import { useCopilotSessionStore } from "../lib/stores/copilot-session-store";
import { COPILOT_ACTION_FIND_TRIANGLES, COPILOT_CANDLE_COUNT_LABEL } from "../lib/copilot-strings";

vi.mock("../components/copilot/use-copilot-models", () => ({
  useCopilotModels: () => ({
    response: { models: [{ id: "m1", label: "Model 1" }], default_model: "m1" },
    loading: false,
    error: null,
  }),
}));

describe("layout and language (plan 10)", () => {
  beforeEach(() => {
    localStorage.clear();
    resetCopilotApiMockSessionsForTests();
    clearCopilotModelsCache();
    useAiStore.setState({
      messages: [],
      inFlight: false,
      lastError: null,
      health: { ok: true },
      mode: "manual",
    });
    useChartStore.setState({ connection: "live", symbol: "BTCUSDT", interval: "1h" });
    useCopilotSessionStore.setState({
      api: null,
      sessions: [],
      activeSessionId: "sess-1",
      modelId: "m1",
      sessionCache: {},
      sessionsError: null,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("Thu gọn toggles intent controls, candle control, and quick actions", () => {
    const api = createCopilotApi({ forceMock: true });
    render(<CopilotPanel client={null} api={api} />);

    expect(screen.getByTestId("copilot-intent-controls")).toBeTruthy();
    expect(screen.getByText(COPILOT_CANDLE_COUNT_LABEL)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPILOT_ACTION_FIND_TRIANGLES })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Thu gọn" }));

    expect(screen.queryByTestId("copilot-intent-controls")).toBeNull();
    expect(screen.queryByText(COPILOT_CANDLE_COUNT_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: COPILOT_ACTION_FIND_TRIANGLES })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mở rộng" }));

    expect(screen.getByTestId("copilot-intent-controls")).toBeTruthy();
    expect(screen.getByText(COPILOT_CANDLE_COUNT_LABEL)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPILOT_ACTION_FIND_TRIANGLES })).toBeTruthy();
  });
});
