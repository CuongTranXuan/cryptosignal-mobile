import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentMarker, Candle, PatternShape } from "../lib/pattern-shape";
import { useChartStore } from "../lib/stores/chart-store";
import { useMarkerStore } from "../lib/stores/marker-store";
import { useShapeStore } from "../lib/stores/shape-store";
import { useAiStore } from "../lib/stores/ai-store";
import {
  AUTO_DRAW_PROMPT,
  COPILOT_ERROR,
  COPILOT_ERROR_CREDITS_EXHAUSTED,
  COPILOT_ERROR_RATE_LIMITED,
  COPILOT_ERROR_UNAUTHORIZED,
  COPILOT_SERVER_PICKED_SHAPES,
  HEAD_SHOULDERS_PROMPT,
  TRIANGLES_PROMPT,
} from "../lib/copilot-strings";
import { createCopilotApi } from "../lib/copilot-api";
import { clearCopilotModelsCache, loadCopilotModels } from "../lib/copilot-models-cache";
import { LEGACY_SESSIONS_STORAGE_KEY } from "../lib/copilot-session-migration";
import { resetCopilotApiMockSessionsForTests } from "../lib/copilot-api";
import { useCopilotSessionStore } from "../lib/stores/copilot-session-store";
import { createCopilotClient } from "../lib/use-copilot";
import { copilotStepLabels } from "../components/copilot-step-list";

const c0: Candle = {
  time: 1709996400,
  open: 0.8,
  high: 1.1,
  low: 0.7,
  close: 1.0,
  volume: 12,
};

const c1: Candle = {
  time: 1710000000,
  open: 1,
  high: 2,
  low: 0.5,
  close: 1.5,
  volume: 10,
};

const c2: Candle = {
  time: 1710003600,
  open: 1.5,
  high: 2.5,
  low: 1.4,
  close: 2.0,
  volume: 8,
};

const c3Forming: Candle = {
  time: 1710007200,
  open: 2,
  high: 2.2,
  low: 1.9,
  close: 2.1,
  volume: 5,
};

const validShape = (id = "s1"): PatternShape => ({
  id,
  symbol: "BTCUSDT",
  interval: "1h",
  kind: "polyline",
  name: "Triangle",
  status: "preview",
  source: "agent",
  confidence: 0.8,
  points: [
    { time: c0.time, price: 1 },
    { time: c1.time, price: 2 },
    { time: c2.time, price: 1.5 },
  ],
  priceLow: null,
  priceHigh: null,
});

function sseChunk(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

async function resetStores() {
  localStorage.clear();
  resetCopilotApiMockSessionsForTests();
  localStorage.removeItem(LEGACY_SESSIONS_STORAGE_KEY);
  const api = createCopilotApi({ forceMock: true });
  clearCopilotModelsCache();
  await loadCopilotModels(api);
  useCopilotSessionStore.getState().setApi(api);
  await useCopilotSessionStore.getState().bootstrap();
  useCopilotSessionStore.setState({
    reasoningEffort: "low",
    customCandleCount: null,
    lastAnalyzeMeta: null,
    lastDetectedRegime: null,
    streamingIntentCheck: null,
    lastAnalysisEvent: null,
  });
  useChartStore.setState({
    symbol: "BTCUSDT",
    interval: "1h",
    candles: [c0, c1, c2, c3Forming],
    tickerPercent: null,
    connection: "live",
    shapesResetSignal: 0,
  });
  useShapeStore.setState({ shapes: [], selectedId: null });
  useMarkerStore.setState({ markers: [] });
  useAiStore.setState({
    mode: "manual",
    messages: [],
    inFlight: false,
    lastError: null,
    panelWidth: 360,
    health: null,
  });
}

describe("use-copilot / createCopilotClient", () => {
  beforeEach(async () => {
    await resetStores();
    vi.restoreAllMocks();
  });

  it("pollHealth hits /v1/copilot/health on public base URL", async () => {
    const prev = process.env.NEXT_PUBLIC_COPILOT_URL;
    process.env.NEXT_PUBLIC_COPILOT_URL = "https://copilot.example.com";
    try {
      const fetchMock = vi.fn(async () =>
        new Response(JSON.stringify({ ok: true, style: "openai", model: "m", baseHost: "x" }), {
          status: 200,
        }),
      );
      const client = createCopilotClient({
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      await client.pollHealth();
      const calls = fetchMock.mock.calls as unknown as [string][];
      expect(calls[0]?.[0]).toBe("https://copilot.example.com/v1/copilot/health");
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_COPILOT_URL;
      else process.env.NEXT_PUBLIC_COPILOT_URL = prev;
    }
  });

  it("uses NEXT_PUBLIC_COPILOT_URL when set", async () => {
    const prev = process.env.NEXT_PUBLIC_COPILOT_URL;
    process.env.NEXT_PUBLIC_COPILOT_URL = "https://copilot.example.com/";
    try {
      const fetchMock = vi.fn(async () =>
        streamResponse([sseChunk("done", {})]),
      );
      const client = createCopilotClient({
        fetchImpl: fetchMock as unknown as typeof fetch,
        getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
      });
      await client.analyze("hi");
      const calls = fetchMock.mock.calls as unknown as [string][];
      expect(calls[0]?.[0]).toBe("https://copilot.example.com/v1/copilot/analyze");
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_COPILOT_URL;
      else process.env.NEXT_PUBLIC_COPILOT_URL = prev;
    }
  });

  it("exposes exact preset prompt strings", () => {
    expect(TRIANGLES_PROMPT).toBe(
      "Tìm tam giác cân trong cửa sổ nến đã đóng này. Return PatternShape polyline(s). Reply and summarize in Vietnamese; output all text in Vietnamese.",
    );
    expect(HEAD_SHOULDERS_PROMPT).toBe(
      "Tìm mẫu vai đầu vai trong cửa sổ nến đã đóng này. Return PatternShape polyline(s). Reply and summarize in Vietnamese; output all text in Vietnamese.",
    );
    expect(AUTO_DRAW_PROMPT).toBe(
      "Tự vẽ: cập nhật mẫu hình cho nến đóng mới nhất. Update patterns for the latest closed candle. Reply and summarize in Vietnamese; output all text in Vietnamese.",
    );
  });

  it("sends reasoning_effort when session store has a supported effort", async () => {
    useCopilotSessionStore.setState({ reasoningEffort: "low" });
    const fetchMock = vi.fn(async () => streamResponse([sseChunk("done", {})]));
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");
    const body = JSON.parse(
      String((fetchMock.mock.calls as unknown as [string, RequestInit][])[0]![1].body),
    );
    expect(body.reasoning_effort).toBe("low");
    expect(body.candle_count).toBe(3);
  });

  it("shows detected regime from SSE before model text arrives", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("regime", {
          ltf: { regime: "trend_down" },
          htf: {},
          intent_check: {
            detected_regime: "trend_down",
            bias_conflict: true,
            message: "conflict",
          },
        }),
        sseChunk("text", { delta: "late reply" }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");
    expect(useCopilotSessionStore.getState().lastDetectedRegime).toBe("trend_down");
    expect(useCopilotSessionStore.getState().streamingIntentCheck?.bias_conflict).toBe(true);
    const agent = useAiStore.getState().messages.find((m) => m.role === "agent");
    expect(agent?.content).not.toContain("Chế độ thị trường");
  });

  it("stores analysis SSE when filled and ignores empty analysis", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("analysis", { bias: "neutral", evidence_for: [], evidence_against: [] }),
        sseChunk("analysis", {
          bias: "bullish",
          evidence_for: ["breakout"],
          confidence: 0.6,
        }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");
    expect(useCopilotSessionStore.getState().lastAnalysisEvent?.bias).toBe("bullish");
    expect(useCopilotSessionStore.getState().lastAnalysisEvent?.evidence_for).toContain("breakout");
  });

  it("applies SSE meta candle_count_used to session store", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("meta", {
          model: "provider-a/model-alpha",
          candle_count_requested: 300,
          candle_count_used: 200,
          clamped: true,
        }),
        sseChunk("text", { delta: "ok" }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");
    expect(useCopilotSessionStore.getState().lastAnalyzeMeta?.candle_count_used).toBe(200);
    expect(useCopilotSessionStore.getState().candleCount).toBe(200);
  });

  it("accepts SSE markers with drawing_id guardrail anchors", async () => {
    const anchor = {
      id: "anchor-drw_test",
      symbol: "BTCUSDT",
      interval: "1h",
      time: c1.time,
      side: "neutral",
      position: "inBar",
      shape: "circle",
      label: "Neo",
      confidence: 0.8,
      source: "agent",
      drawing_id: "drw_test",
      guardrail: {
        regime: "range",
        confidence: 0.8,
        evidence_against: [],
        invalidation: null,
      },
    };
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("markers", { markers: [anchor] }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("markers");
    expect(useMarkerStore.getState().markers).toHaveLength(0);
    const content = useAiStore.getState().messages.find((m) => m.role === "agent")?.content ?? "";
    expect(content).not.toContain("điểm neo");
    expect(content).not.toContain("điểm neo không hợp lệ");
  });

  it("streams text+shapes into agent message and setPreview", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("text", { delta: "Found " }),
        sseChunk("text", { delta: "a triangle" }),
        sseChunk("shapes", { shapes: [validShape("tri-1")] }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000",
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze(TRIANGLES_PROMPT);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("http://127.0.0.1:8000/v1/copilot/analyze");
    expect(call[1].method).toBe("POST");
    const body = JSON.parse(String(call[1].body));
    expect(body.prompt).toContain(TRIANGLES_PROMPT);
    expect(body.prompt).toContain("[Analysis window]");
    expect(body.closedCandles).toEqual([c0, c1, c2]);
    expect(body.from).toBe(c0.time);
    expect(body.to).toBe(c2.time);

    const ai = useAiStore.getState();
    expect(ai.inFlight).toBe(false);
    expect(ai.messages).toEqual([
      expect.objectContaining({ role: "user", content: TRIANGLES_PROMPT }),
      expect.objectContaining({
        role: "agent",
        content: expect.stringMatching(/Found a triangle[\s\S]*Đã vẽ 1 hình trên biểu đồ/),
      }),
    ]);
    expect(useShapeStore.getState().previews().map((s) => s.id)).toEqual(["tri-1"]);
    expect(useShapeStore.getState().committed().map((s) => s.id)).toEqual([]);
    expect(body.existingMarkers).toEqual([]);
    expect(useMarkerStore.getState().markers).toEqual([]);
  });

  it("streams markers into the marker store without touching user shapes", async () => {
    // N24: earlier unpinned AI shapes are replaced per run; user-drawn shapes stay.
    const committed = {
      ...validShape("keep"),
      source: "human" as const,
      status: "committed" as const,
    };
    useShapeStore.setState({ shapes: [committed], selectedId: null });

    const marker: AgentMarker = {
      id: "anchor-drw_test",
      symbol: "BTCUSDT",
      interval: "1h",
      time: c1.time,
      side: "neutral",
      position: "inBar",
      shape: "circle",
      label: "Neo",
      confidence: 0.7,
      source: "agent",
      drawing_id: "tri-1",
    };

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("shapes", { shapes: [validShape("tri-1")] }),
        sseChunk("markers", {
          markers: [
            marker,
            { ...marker, id: "off", time: 999 },
            { ...marker, id: "orphan", drawing_id: "not-on-chart" },
          ],
        }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("signals");

    expect(useShapeStore.getState().previews().map((s) => s.id)).toEqual(["tri-1"]);
    expect(useShapeStore.getState().committed().map((s) => s.id)).toEqual(["keep"]);
    expect(useMarkerStore.getState().markers.map((m) => m.id)).toEqual(["anchor-drw_test"]);
    const agentMsg = useAiStore.getState().messages.find((m) => m.role === "agent");
    expect(agentMsg?.content).toContain("Đã vẽ 1 hình trên biểu đồ");
    expect(agentMsg?.content).toContain("Đã đặt 1 điểm neo.");
    expect(useAiStore.getState().messages.find((m) => m.role === "agent")?.content).toContain("Bỏ qua");
  });

  it("error event fails without touching committed shapes or calling setPreview", async () => {
    const committed = { ...validShape("keep"), status: "committed" as const };
    useShapeStore.setState({ shapes: [committed], selectedId: null });

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("text", { delta: "oops" }),
        sseChunk("error", { message: "Copilot failed: provider unauthorized" }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("find patterns");

    expect(useAiStore.getState().lastError).toBe(COPILOT_ERROR_UNAUTHORIZED);
    expect(useAiStore.getState().inFlight).toBe(false);
    expect(useShapeStore.getState().committed()).toEqual([
      expect.objectContaining({ id: "keep", status: "committed" }),
    ]);
    expect(useShapeStore.getState().previews()).toHaveLength(0);
  });

  it("maps HTTP 401/402/403/429/503 to spec error strings", async () => {
    for (const [status, message] of [
      [401, COPILOT_ERROR_UNAUTHORIZED],
      [402, COPILOT_ERROR_CREDITS_EXHAUSTED],
      [403, COPILOT_ERROR_UNAUTHORIZED],
      [429, COPILOT_ERROR_RATE_LIMITED],
      [503, COPILOT_ERROR],
    ] as const) {
      await resetStores();
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "x" }), { status }));
      const client = createCopilotClient({
        fetchImpl: fetchMock as unknown as typeof fetch,
        getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
      });
      await client.analyze("hi");
      expect(useAiStore.getState().lastError).toBe(message);
      expect(useAiStore.getState().inFlight).toBe(false);
    }
  });

  it("sends viewport-aligned closed candles and annotated prompt", async () => {
    const extra: Candle[] = [];
    for (let i = 0; i < 40; i++) {
      extra.push({
        time: 1709852400 + i * 3600,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        volume: 1,
      });
    }
    const forming = c3Forming;
    useChartStore.setState({ candles: [...extra, c0, c1, c2, forming] });
    const closed = new Set([...extra, c0, c1, c2].map((c) => c.time));
    // Visible only the last few closed bars (c0..c2)
    const visible = { from: c0.time, to: c2.time };

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("text", { delta: "ok" }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => closed,
      getCoordApi: () =>
        ({
          timeToCoordinate: () => null,
          priceToCoordinate: () => null,
          coordinateToTime: () => null,
          coordinateToPrice: () => null,
          revealTimes: vi.fn(),
          getVisibleTimeRange: () => visible,
        }) as import("../lib/chart-api").ChartCoordinateApi,
    });

    await client.analyze("Find triangles in this window");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.from).toBeGreaterThanOrEqual(visible.from - 2 * 3600);
    expect(body.to).toBe(c2.time);
    expect(body.closedCandles.every((c: Candle) => c.time >= body.from && c.time <= body.to)).toBe(
      true,
    );
    expect(body.closedCandles.length).toBeLessThan(closed.size);
    expect(body.prompt).toContain("this window");
    expect(body.prompt).toContain("mode=viewport");
  });

  it("widens closed candles when the user names full history", async () => {
    const extra: Candle[] = [];
    for (let i = 0; i < 40; i++) {
      extra.push({
        time: 1709852400 + i * 3600,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        volume: 1,
      });
    }
    useChartStore.setState({ candles: [...extra, c0, c1, c2, c3Forming] });
    const closed = new Set([...extra, c0, c1, c2].map((c) => c.time));
    const visible = { from: c0.time, to: c2.time };

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("text", { delta: "ok" }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => closed,
      getCoordApi: () =>
        ({
          timeToCoordinate: () => null,
          priceToCoordinate: () => null,
          coordinateToTime: () => null,
          coordinateToPrice: () => null,
          revealTimes: vi.fn(),
          getVisibleTimeRange: () => visible,
        }) as import("../lib/chart-api").ChartCoordinateApi,
    });

    await client.analyze("Draw the major trend across full history");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.closedCandles.length).toBe(closed.size);
    expect(body.from).toBe(extra[0]!.time);
    expect(body.to).toBe(c2.time);
    expect(body.prompt).toContain("mode=all");
    expect(body.prompt).toMatch(/full\/loaded history|named another range/i);
  });

  it("does not call analyze when only a forming candle exists", async () => {
    useChartStore.setState({ candles: [c3Forming] });
    const fetchMock = vi.fn();
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set(),
    });
    await client.analyze("hi");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useAiStore.getState().inFlight).toBe(false);
  });

  it("stop aborts in-flight analyze and allows another send", async () => {
    let seenSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (_url, init) => {
      seenSignal = init?.signal ?? undefined;
      await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
      return streamResponse([]);
    });

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    const first = client.analyze("hang");
    await vi.waitFor(() => expect(useAiStore.getState().inFlight).toBe(true));

    client.stop();
    await first;

    expect(seenSignal?.aborted).toBe(true);
    expect(useAiStore.getState().inFlight).toBe(false);
    expect(useAiStore.getState().lastError).toBeNull();

    fetchMock.mockImplementation(async () =>
      streamResponse([sseChunk("text", { delta: "ok" }), sseChunk("done", {})]),
    );
    await client.analyze("second");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(useAiStore.getState().inFlight).toBe(false);
  });

  it("Auto-Draw coalesce queues while inFlight and runs one follow-up on finish", async () => {
    let resolveFirst!: (value: Response) => void;
    const firstPromise = new Promise<Response>((r) => {
      resolveFirst = r;
    });
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return firstPromise;
      return streamResponse([
        sseChunk("text", { delta: "follow-up" }),
        sseChunk("shapes", { shapes: [validShape("auto-2")] }),
        sseChunk("done", {}),
      ]);
    });

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    useAiStore.getState().setMode("auto");

    const first = client.analyze("manual start");
    await vi.waitFor(() => expect(useAiStore.getState().inFlight).toBe(true));

    client.onClosedKline();
    client.onClosedKline();

    resolveFirst(
      streamResponse([
        sseChunk("text", { delta: "first" }),
        sseChunk("shapes", { shapes: [validShape("auto-1")] }),
        sseChunk("done", {}),
      ]),
    );
    await first;
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(useAiStore.getState().inFlight).toBe(false));

    const bodies = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map((c) =>
      JSON.parse(String(c[1].body)),
    );
    expect(bodies[1]?.prompt).toContain(AUTO_DRAW_PROMPT);
    expect(useShapeStore.getState().previews().map((s) => s.id)).toContain("auto-2");
    expect(useShapeStore.getState().committed().map((s) => s.id)).toEqual([]);
  });

  it("superseded done finishes without failure and does not clear previews", async () => {
    useShapeStore.getState().setPreview([validShape("prior")]);

    const fetchMock = vi.fn(async () =>
      streamResponse([sseChunk("done", { superseded: true })]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("queued waiter");

    expect(useAiStore.getState().lastError).toBeNull();
    expect(useAiStore.getState().inFlight).toBe(false);
    expect(useShapeStore.getState().previews().map((s) => s.id)).toEqual(["prior"]);
  });

  it("extendRange merges fetched klines using from/to ms range", async () => {
    const fetchKlines = vi.fn(async () => ({
      candles: [
        { time: 1709996400, open: 0.5, high: 1, low: 0.4, close: 0.9, volume: 3 },
        c1,
      ],
      closeTimesMs: [1709999999999, 1710003599999],
    }));

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("shapes", { shapes: [validShape("x")] }),
        sseChunk("extendRange", { from: 1709996400, to: 1710000000 }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      fetchKlines,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("extend");

    expect(fetchKlines).toHaveBeenCalledWith("BTCUSDT", "1h", 1000, {
      startTimeMs: 1709996400 * 1000,
      endTimeMs: 1710000000 * 1000,
    });
    const times = useChartStore.getState().candles.map((c) => c.time);
    expect(times[0]).toBe(1709996400);
    expect(times).toContain(c1.time);
    expect(times).toContain(c2.time);
  });

  it("keeps agent trendline with one forward endpoint on the projection grid", async () => {
    const forwardRay = {
      ...validShape("forward-ray"),
      kind: "trendline" as const,
      points: [
        { time: c1.time, price: 1 },
        { time: c2.time + 3600, price: 2 },
      ],
    };

    const fetchMock = vi.fn(async () =>
      streamResponse([sseChunk("shapes", { shapes: [forwardRay] }), sseChunk("done", {})]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("project trend");

    expect(useShapeStore.getState().previews().map((s) => s.id)).toEqual(["forward-ray"]);
    expect(useShapeStore.getState().committed().map((s) => s.id)).toEqual([]);
  });

  it("drops shapes with points outside closed candle times", async () => {
    const outOfWindow = {
      ...validShape("off-window"),
      points: [
        { time: c1.time, price: 1 },
        { time: c2.time, price: 2 },
        { time: 9999999999, price: 1.5 },
      ],
    };

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("shapes", { shapes: [validShape("ok"), outOfWindow] }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("filter times");

    expect(useShapeStore.getState().previews().map((s) => s.id)).toEqual(["ok"]);
    expect(useShapeStore.getState().committed().map((s) => s.id)).toEqual([]);
    expect(useAiStore.getState().lastError).toBeNull();
    const agentMsg = useAiStore.getState().messages.find((m) => m.role === "agent");
    expect(agentMsg?.content).toContain("Đã vẽ 1 hình trên biểu đồ");
    expect(agentMsg?.content).toContain("Bỏ qua");
  });

  it("clearAll shapes when chart shapesResetSignal increments", async () => {
    useShapeStore.getState().setPreview([validShape("gone")]);
    useMarkerStore.getState().setMarkers([
      {
        id: "anchor-gone",
        symbol: "BTCUSDT",
        interval: "1h",
        time: c1.time,
        side: "neutral",
        position: "inBar",
        shape: "circle",
        label: "Neo",
        confidence: 0.5,
        source: "agent",
        drawing_id: "drw_gone",
      },
    ]);
    const client = createCopilotClient({
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    client.watchShapesReset();
    useChartStore.getState().resetShapesSignal();
    await vi.waitFor(() => expect(useShapeStore.getState().shapes).toHaveLength(0));
    expect(useMarkerStore.getState().markers).toHaveLength(0);
    client.dispose();
  });

  it("drops invalid shapes and notes ids in lastError", async () => {
    const bad = {
      id: "bad-poly",
      symbol: "BTCUSDT",
      interval: "1h",
      kind: "polyline",
      name: "Broken",
      status: "preview",
      source: "agent",
      confidence: 0.5,
      points: [{ time: 1, price: 1 }],
      priceLow: null,
      priceHigh: null,
    };

    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("shapes", { shapes: [validShape("ok"), bad] }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("parse");

    expect(useShapeStore.getState().previews().map((s) => s.id)).toEqual(["ok"]);
    expect(useShapeStore.getState().committed().map((s) => s.id)).toEqual([]);
    expect(useAiStore.getState().lastError).toBeNull();
    expect(
      useAiStore.getState().messages.find((m) => m.role === "agent")?.content,
    ).toContain("Bỏ qua");
  });

  it("does not append Đã vẽ when shapes are empty and server summary covers no picks", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("text", { delta: "Đang phân tích…\n\n" }),
        sseChunk("text", { delta: "Mô hình đã xong. Đang dựng lớp phủ…" }),
        sseChunk("text", {
          delta: "\n\nKhông có mô hình hợp lệ trên cửa sổ này.\n",
        }),
        sseChunk("shapes", { shapes: [], skipped: [], skipped_count: 0 }),
        sseChunk("analysis", {
          bias: "neutral",
          no_valid_pattern: true,
          evidence_for: [],
          evidence_against: [],
        }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");
    const content = useAiStore.getState().messages.find((m) => m.role === "agent")?.content ?? "";
    expect(content).toContain("Không có mô hình hợp lệ");
    expect(content).not.toMatch(/Đã vẽ\s*0/);
    expect(content).not.toContain("Đã vẽ 0 hình");
  });

  it("handles C.11 SSE order: text chunks, regime retry, merged meta, single fallback note", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("text", { delta: "Đang phân tích…\n\n" }),
        sseChunk("regime", {
          regime: "range",
          intent_check: { detected_regime: "range", bias_conflict: false },
        }),
        sseChunk("meta", {
          model: "provider-a/model-alpha",
          candle_count_requested: 300,
          candle_count_used: 200,
          clamped: true,
        }),
        sseChunk("regime", {
          regime: "trend_up",
          intent_check: { detected_regime: "trend_up", bias_conflict: false },
        }),
        sseChunk("text", { delta: "Mô hình đã xong. " }),
        sseChunk("text", { delta: "Server summary.\n" }),
        sseChunk("shapes", { shapes: [validShape("c11")], skipped: [], skipped_count: 0 }),
        sseChunk("analysis", {
          bias: "bullish",
          evidence_for: ["breakout"],
          evidence_against: [],
          summary_direction: "bullish",
        }),
        sseChunk("text", { delta: "\n\nLớp phủ overlay." }),
        sseChunk("meta", {
          model: "provider-a/model-alpha",
          candle_count_requested: 300,
          candle_count_used: 200,
          clamped: true,
          intent_budget_fallback: true,
        }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");

    expect(useCopilotSessionStore.getState().lastDetectedRegime).toBe("trend_up");
    const meta = useCopilotSessionStore.getState().lastAnalyzeMeta;
    expect(meta?.candle_count_used).toBe(200);
    expect(meta?.candle_count_requested).toBe(300);
    expect(meta?.intent_budget_fallback).toBe(true);

    const content = useAiStore.getState().messages.find((m) => m.role === "agent")?.content ?? "";
    expect(content).toContain("Đang phân tích…");
    expect(content).toContain("Mô hình đã xong.");
    expect(content).toContain("Server summary.");
    expect(content).toContain("Lớp phủ overlay.");
    const fallbackMatches = content.match(new RegExp(COPILOT_SERVER_PICKED_SHAPES, "g"));
    expect(fallbackMatches?.length ?? 0).toBe(1);
  });

  it("clears fallback flags after a fallback run before a normal run", async () => {
    const fallbackThenNormal = vi
      .fn()
      .mockImplementationOnce(async () =>
        streamResponse([
          sseChunk("meta", {
            model: "provider-a/model-alpha",
            candle_count_requested: 300,
            candle_count_used: 200,
            clamped: false,
            validator_fallback: true,
          }),
          sseChunk("text", { delta: "fallback" }),
          sseChunk("done", {}),
        ]),
      )
      .mockImplementationOnce(async () =>
        streamResponse([
          sseChunk("meta", {
            model: "provider-a/model-alpha",
            candle_count_requested: 300,
            candle_count_used: 200,
            clamped: false,
          }),
          sseChunk("text", { delta: "normal" }),
          sseChunk("done", {}),
        ]),
      );

    const client = createCopilotClient({
      fetchImpl: fallbackThenNormal as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("first");
    await client.analyze("second");

    const messages = useAiStore.getState().messages.filter((m) => m.role === "agent");
    const second = messages[messages.length - 1]?.content ?? "";
    expect(second).not.toContain(COPILOT_SERVER_PICKED_SHAPES);
    expect(useCopilotSessionStore.getState().lastAnalyzeMeta?.validator_fallback).toBeUndefined();
    expect(useCopilotSessionStore.getState().lastAnalyzeMeta?.intent_budget_fallback).toBeUndefined();
  });

  it("does not append fallback chat note until done when meta arrives early without flags", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("meta", {
          model: "provider-a/model-alpha",
          candle_count_requested: 300,
          candle_count_used: 200,
          clamped: false,
          intent_budget_fallback: true,
        }),
        sseChunk("text", { delta: "partial" }),
        sseChunk("meta", {
          model: "provider-a/model-alpha",
          candle_count_requested: 300,
          candle_count_used: 200,
          clamped: false,
          validator_fallback: true,
        }),
        sseChunk("done", {}),
      ]),
    );
    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });
    await client.analyze("hi");
    const content = useAiStore.getState().messages.find((m) => m.role === "agent")?.content ?? "";
    const fallbackMatches = content.match(new RegExp(COPILOT_SERVER_PICKED_SHAPES, "g"));
    expect(fallbackMatches?.length ?? 0).toBe(1);
    expect(useCopilotSessionStore.getState().lastAnalyzeMeta?.validator_fallback).toBe(true);
    expect(useCopilotSessionStore.getState().lastAnalyzeMeta?.intent_budget_fallback).toBe(true);
  });

  it("lists analyze steps once per SSE event name in first-seen order", async () => {
    const fetchMock = vi.fn(async () =>
      streamResponse([
        sseChunk("regime", {
          ltf: { regime: "trend_down" },
          htf: {},
        }),
        sseChunk("text", { delta: "one" }),
        sseChunk("text", { delta: "two" }),
        sseChunk("done", {}),
      ]),
    );

    const client = createCopilotClient({
      fetchImpl: fetchMock as unknown as typeof fetch,
      getClosedTimes: () => new Set([c0.time, c1.time, c2.time]),
    });

    await client.analyze("steps");

    const labels = copilotStepLabels(useCopilotSessionStore.getState().analyzeSteps);
    expect(labels).toEqual(["Chế độ", "Tóm tắt", "Xong"]);
  });
});
