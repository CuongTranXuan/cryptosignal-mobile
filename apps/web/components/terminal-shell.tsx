"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import type { ChartCoordinateApi } from "../lib/chart-api";
import { useAiStore } from "../lib/stores/ai-store";
import { useBinanceMarket } from "../lib/use-binance-market";
import { configureChartHistory } from "../lib/chart-history";
import { createChartStateApi } from "../lib/chart-state";
import { createCopilotApi } from "../lib/copilot-api";
import { createCopilotFeedbackClient } from "../lib/copilot-feedback";
import { setCopilotFeedbackClient } from "../lib/copilot-feedback-host";
import { useCopilotSessionStore } from "../lib/stores/copilot-session-store";
import { createCopilotClient, type CopilotClient } from "../lib/use-copilot";
import { ChartCanvas } from "./chart-canvas";
import { ChartHistoryBar } from "./chart-history-bar";
import { CopilotModelBanner } from "./copilot/copilot-model-bar";
import { CopilotPanel } from "./copilot-panel";
import { PatternsTable } from "./patterns-table";
import { TopBar } from "./top-bar";

export function TerminalShell() {
  const { closedTimes } = useBinanceMarket();
  const panelWidth = useAiStore((s) => s.panelWidth);
  const setPanelWidth = useAiStore((s) => s.setPanelWidth);

  const coordApiRef = useRef<ChartCoordinateApi | null>(null);
  const clientRef = useRef<CopilotClient | null>(null);
  const prevClosedRef = useRef<Set<number>>(new Set());
  const closedTimesRef = useRef(closedTimes);
  closedTimesRef.current = closedTimes;

  const copilotApi = useMemo(
    () =>
      createCopilotApi({
        forceMock: process.env.NEXT_PUBLIC_COPILOT_MOCK === "1",
      }),
    [],
  );

  const client = useMemo(() => {
    const c = createCopilotClient({
      getClosedTimes: () => closedTimesRef.current,
      getCoordApi: () => coordApiRef.current,
    });
    clientRef.current = c;
    return c;
  }, []);

  useEffect(() => {
    configureChartHistory({
      api: createChartStateApi({ forceMock: process.env.NEXT_PUBLIC_COPILOT_MOCK === "1" }),
      getView: () => {
        const range = coordApiRef.current?.getVisibleTimeRange() ?? null;
        return range ? { from: Math.round(range.from), to: Math.round(range.to) } : null;
      },
      applyView: (view) => coordApiRef.current?.setVisibleTimeRange?.(view),
      waitForCandles: true,
    });
    useCopilotSessionStore.getState().setApi(copilotApi);
    void useCopilotSessionStore.getState().bootstrap();
  }, [copilotApi]);

  useEffect(() => {
    const feedback = createCopilotFeedbackClient(copilotApi, {
      getSessionId: () => useCopilotSessionStore.getState().activeSessionId,
      getMessageId: () => {
        const messages = useAiStore.getState().messages;
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = messages[i];
          if (m?.role === "agent") return m.id;
        }
        return null;
      },
      onError: (message) => useAiStore.getState().appendText(`\n\n(${message})`),
    });
    setCopilotFeedbackClient(feedback);
    return () => {
      feedback.dispose();
      setCopilotFeedbackClient(null);
    };
  }, [copilotApi]);

  useEffect(() => {
    client.watchShapesReset();
    void client.pollHealth();
    const healthTimer = window.setInterval(() => {
      void client.pollHealth();
    }, 30_000);
    return () => {
      window.clearInterval(healthTimer);
      client.dispose();
      clientRef.current = null;
    };
  }, [client]);

  useEffect(() => {
    const prev = prevClosedRef.current;
    let sawNew = false;
    for (const t of closedTimes) {
      if (!prev.has(t)) {
        sawNew = true;
        break;
      }
    }
    prevClosedRef.current = new Set(closedTimes);
    if (sawNew && prev.size > 0) {
      client.onClosedKline();
    }
  }, [closedTimes, client]);

  const defaultCopilotPct = Math.min(45, Math.max(18, (panelWidth / 1200) * 100));

  const [stackedLayout, setStackedLayout] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 800px)");
    const sync = () => setStackedLayout(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col bg-[#0b0e14] text-[#eaecef]">
      <TopBar api={copilotApi} />
      <CopilotModelBanner api={copilotApi} />
      <Group
        orientation={stackedLayout ? "vertical" : "horizontal"}
        className="terminal-shell min-h-0 flex-1"
        onLayoutChanged={(layout) => {
          const copilotKey = Object.keys(layout).find((k) => k.includes("copilot")) ?? Object.keys(layout)[1];
          if (!copilotKey) return;
          const pct = layout[copilotKey];
          if (typeof pct === "number") {
            setPanelWidth(Math.round((pct / 100) * (window.innerWidth || 1200)));
          }
        }}
      >
        <Panel
          id="chart"
          minSize="40%"
          defaultSize={`${100 - defaultCopilotPct}%`}
          className="terminal-shell-chart min-w-0"
        >
          <div className="flex h-full min-h-0 flex-col">
            <ChartHistoryBar />
            <ChartCanvas coordApiRef={coordApiRef} />
            <PatternsTable />
          </div>
        </Panel>
        <Separator
          className={
            stackedLayout
              ? "h-1 w-full bg-[#2b313a] hover:bg-[#f0b90b]"
              : "w-1 bg-[#2b313a] hover:bg-[#f0b90b]"
          }
        />
        <Panel
          id="copilot"
          minSize="18%"
          defaultSize={`${defaultCopilotPct}%`}
          onResize={(size) => {
            setPanelWidth(Math.round(size.inPixels));
          }}
          className="terminal-shell-copilot min-w-0"
        >
          <CopilotPanel client={client} api={copilotApi} />
        </Panel>
      </Group>
    </div>
  );
}
