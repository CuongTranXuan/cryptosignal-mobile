"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ChartCoordinateApi } from "../lib/chart-api";
import { shapeDisplayName } from "../lib/shape-labels";
import { CHART_ACTIVE_LAYERS, CHART_GHOST_PREVIEW } from "../lib/copilot-strings";
import { buildHumanShape, shouldAutoCommit } from "../lib/human-draw";
import { snapPriceToNearestCandleOhlc } from "../lib/magnet-snap";
import {
  extendedTrendlineEndpoints,
  mapShapeToPixels,
  mapZoneToRect,
  pixelsToPoint,
} from "../lib/overlay-map";
import { shapeVisibleOnInterval, type PatternShape } from "../lib/pattern-shape";
import { useChartStore } from "../lib/stores/chart-store";
import { useDrawToolStore, type ShapeDrawTool } from "../lib/stores/draw-tool-store";
import { getCopilotFeedbackClient } from "../lib/copilot-feedback-host";
import { shapeFeedbackSnapshot } from "../lib/copilot-shape-snapshot";
import { useShapeStore } from "../lib/stores/shape-store";
import { DrawToolbar } from "./draw-toolbar";

const NODE_R = 5;
/** Hit-target radius in px (diameter ≥ 16) so nodes are easy to grab. */
const NODE_HIT_R = 8;
const PREVIEW_STROKE = "#f0b90b";
const COMMITTED_STROKE = "#0ecb81";
const HUMAN_STROKE = "#3b82f6";
const ZONE_FILL = "rgba(240, 185, 11, 0.18)";

type ShapeOverlayProps = {
  coordApiRef: MutableRefObject<ChartCoordinateApi | null>;
  overlayTick: number;
};

type DragState =
  | {
      kind: "point";
      shapeId: string;
      index: number;
      points: PatternShape["points"];
      before: Record<string, unknown>;
    }
  | {
      kind: "zone-edge";
      shapeId: string;
      edge: "high" | "low";
      low: number;
      high: number;
      before: Record<string, unknown>;
    };

export function ShapeOverlay({ coordApiRef, overlayTick }: ShapeOverlayProps) {
  const shapes = useShapeStore((s) => s.shapes);
  const selectedId = useShapeStore((s) => s.selectedId);
  const patchPoints = useShapeStore((s) => s.patchPoints);
  const patchZone = useShapeStore((s) => s.patchZone);
  const select = useShapeStore((s) => s.select);
  const addCommitted = useShapeStore((s) => s.addCommitted);

  const tool = useDrawToolStore((s) => s.tool);
  const draftPoints = useDrawToolStore((s) => s.draftPoints);
  const addDraftPoint = useDrawToolStore((s) => s.addDraftPoint);
  const clearDraft = useDrawToolStore((s) => s.clearDraft);
  const setTool = useDrawToolStore((s) => s.setTool);

  const symbol = useChartStore((s) => s.symbol);
  const interval = useChartStore((s) => s.interval);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [magnetOn, setMagnetOn] = useState(false);
  const [textLabel, setTextLabel] = useState("");
  const [measureDrag, setMeasureDrag] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    price1: number;
    price2: number;
  } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [, bump] = useState(0);

  useEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const api = coordApiRef.current;
  void overlayTick;

  const finishWithPoints = useCallback(
    (points: PatternShape["points"], activeTool: ShapeDrawTool, label?: string) => {
      const shape = buildHumanShape({ tool: activeTool, points, label, symbol, interval });
      if (!shape) return;
      addCommitted(shape);
      clearDraft();
      setTool("none");
      if (activeTool === "text") setTextLabel("");
    },
    [addCommitted, clearDraft, interval, setTool, symbol],
  );

  const onFinishPolyline = useCallback(() => {
    const points = useDrawToolStore.getState().draftPoints;
    finishWithPoints(points, "polyline");
  }, [finishWithPoints]);

  const onPointerMove = useCallback(
    (e: ReactPointerEvent) => {
      const drag = dragRef.current;
      const coord = coordApiRef.current;
      if (!drag || !coord || !svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (drag.kind === "point") {
        const lockedShape = useShapeStore.getState().shapes.find((s) => s.id === drag.shapeId);
        if (lockedShape?.locked) return;
        const next = pixelsToPoint(x, y, coord);
        if (next == null) return;
        const points = drag.points.map((p, i) => (i === drag.index ? next : p));
        drag.points = points;
        patchPoints(drag.shapeId, points);
        bump((n) => n + 1);
        return;
      }

      const lockedZone = useShapeStore.getState().shapes.find((s) => s.id === drag.shapeId);
      if (lockedZone?.locked) return;
      const price = coord.coordinateToPrice(y);
      if (price == null) return;
      let low = drag.low;
      let high = drag.high;
      if (drag.edge === "high") high = price;
      else low = price;
      if (!(low < high)) return;
      drag.low = low;
      drag.high = high;
      patchZone(drag.shapeId, low, high);
      bump((n) => n + 1);
    },
    [coordApiRef, patchPoints, patchZone],
  );

  const endDrag = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const shape = useShapeStore.getState().shapes.find((s) => s.id === drag.shapeId);
    const feedback = getCopilotFeedbackClient();
    if (!shape || shape.source !== "agent" || !feedback) return;
    feedback.scheduleEdit(drag.shapeId, drag.before, shapeFeedbackSnapshot(shape));
  }, []);

  const onDrawPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (tool === "none") return;
      if (e.button !== 0) return;
      const coord = coordApiRef.current;
      if (!coord) return;
      const target = e.currentTarget;
      const rect = target.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (tool === "measure") {
        const rawMeasure = pixelsToPoint(x, y, coord);
        if (rawMeasure == null) return;
        e.stopPropagation();
        e.preventDefault();
        target.setPointerCapture(e.pointerId);
        setMeasureDrag({
          x1: x,
          y1: y,
          x2: x,
          y2: y,
          price1: rawMeasure.price,
          price2: rawMeasure.price,
        });
        return;
      }
      if (tool === "text" && !textLabel.trim()) return;
      const raw = pixelsToPoint(x, y, coord);
      if (raw == null) return;
      // Snap time to nearest closed candle so shapes always land on the series.
      const candles = useChartStore.getState().candles;
      let time = Math.round(raw.time);
      if (candles.length > 0) {
        let best = candles[0]!.time;
        let bestDist = Math.abs(best - time);
        for (const c of candles) {
          const d = Math.abs(c.time - time);
          if (d < bestDist) {
            best = c.time;
            bestDist = d;
          }
        }
        time = best;
      }
      let price = raw.price;
      if (magnetOn) {
        price = snapPriceToNearestCandleOhlc(time, price, candles);
      }
      const point = { time, price };
      e.stopPropagation();
      e.preventDefault();

      if (tool === "text") {
        finishWithPoints([point], "text", textLabel);
        return;
      }
      const shapeTool = tool as ShapeDrawTool;
      const nextPoints = [...useDrawToolStore.getState().draftPoints, point];
      addDraftPoint(point);
      if (shouldAutoCommit(shapeTool, nextPoints.length)) {
        finishWithPoints(nextPoints, shapeTool);
      }
    },
    [addDraftPoint, coordApiRef, finishWithPoints, magnetOn, textLabel, tool],
  );

  const onMeasurePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (tool !== "measure" || !measureDrag) return;
      const coord = coordApiRef.current;
      if (!coord || !svgRef.current) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const price = coord.coordinateToPrice(y);
      if (price == null) return;
      setMeasureDrag((m) => (m ? { ...m, x2: x, y2: y, price2: price } : null));
    },
    [coordApiRef, measureDrag, tool],
  );

  const onMeasurePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (tool !== "measure") return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setMeasureDrag(null);
    },
    [tool],
  );

  const onInterval = shapes.filter((s) => shapeVisibleOnInterval(s, interval));
  const committed = onInterval.filter((s) => s.status === "committed");
  const previews = onInterval.filter((s) => s.status === "preview");
  const drawing = tool !== "none";
  const measuring = tool === "measure";

  const draftPixels =
    api && draftPoints.length > 0
      ? draftPoints
          .map((p) => {
            const x = api.timeToCoordinate(p.time);
            const y = api.priceToCoordinate(p.price);
            if (x == null || y == null) return null;
            return { x, y };
          })
          .filter((p): p is { x: number; y: number } => p != null)
      : [];

  return (
    <div className={`absolute inset-0 ${drawing ? "pointer-events-auto" : "pointer-events-none"}`}>
      {(committed.length > 0 || previews.length > 0) && (
        <div className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-[#2b313a] bg-[#181a20]/90 p-2 text-xs backdrop-blur">
          {committed.length > 0 && (
            <div className="mb-1 text-[#848e9c]" data-testid="active-layers-heading">
              {CHART_ACTIVE_LAYERS} ({committed.length}):
            </div>
          )}
          {committed.map((s) => (
            <div
              key={s.id}
              className={`flex items-center gap-1 ${s.source === "human" ? "text-[#3b82f6]" : "text-[#0ecb81]"}`}
            >
              <span>
                • {shapeDisplayName(s)} ({Math.round(s.confidence * 100)}%)
              </span>
            </div>
          ))}
          {previews.length > 0 && (
            <div className="mt-1 text-[#f0b90b]">
              {CHART_GHOST_PREVIEW} ({previews.length})
            </div>
          )}
        </div>
      )}

      {drawing && (
        <div
          className="absolute inset-0 z-20 cursor-crosshair"
          style={{ pointerEvents: "auto", touchAction: "none" }}
          onPointerDown={onDrawPointerDown}
          onPointerMove={measuring ? onMeasurePointerMove : undefined}
          onPointerUp={measuring ? onMeasurePointerUp : undefined}
          onPointerLeave={measuring ? onMeasurePointerUp : undefined}
        />
      )}

      <svg
        ref={svgRef}
        className={`absolute inset-0 z-10 h-full w-full ${drawing ? "pointer-events-none" : "pointer-events-none"}`}
        width={size.w || "100%"}
        height={size.h || "100%"}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        {onInterval.map((shape) => {
          if (!api || shape.hidden) return null;
          if (shape.kind === "zone") {
            return renderZone(shape, api, size.w, selectedId, dragRef, !drawing);
          }
          if (shape.kind === "text") {
            return renderText(shape, api, selectedId, dragRef, select, !drawing);
          }
          return renderPath(shape, api, size.w, selectedId, dragRef, select, !drawing);
        })}
        {measureDrag && (
          <g className="pointer-events-none">
            <line
              x1={measureDrag.x1}
              y1={measureDrag.y1}
              x2={measureDrag.x2}
              y2={measureDrag.y2}
              stroke={HUMAN_STROKE}
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <text
              x={(measureDrag.x1 + measureDrag.x2) / 2}
              y={(measureDrag.y1 + measureDrag.y2) / 2 - 6}
              fill={HUMAN_STROKE}
              fontSize={11}
              textAnchor="middle"
            >
              Δ {formatPriceDelta(measureDrag.price2 - measureDrag.price1)}
            </text>
          </g>
        )}
        {draftPixels.length >= 2 && (
          <path
            d={draftPixels.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ")}
            fill="none"
            stroke={HUMAN_STROKE}
            strokeWidth={1.5}
            strokeDasharray="4 3"
            className="pointer-events-none"
          />
        )}
        {draftPixels.map((p, i) => (
          <circle
            key={`draft-${i}`}
            cx={p.x}
            cy={p.y}
            r={NODE_R}
            fill={HUMAN_STROKE}
            className="pointer-events-none"
          />
        ))}
      </svg>

      <DrawToolbar
        onFinishPolyline={onFinishPolyline}
        magnetOn={magnetOn}
        onMagnetChange={setMagnetOn}
        textLabel={textLabel}
        onTextLabelChange={setTextLabel}
      />
    </div>
  );
}

function formatPriceDelta(delta: number): string {
  const sign = delta >= 0 ? "+" : "";
  return `${sign}${delta.toFixed(2)}`;
}

function renderText(
  shape: PatternShape,
  api: ChartCoordinateApi,
  selectedId: string | null,
  dragRef: MutableRefObject<DragState | null>,
  select: (id: string | null) => void,
  interactive: boolean,
) {
  const point = shape.points[0];
  if (!point || !shape.label) return null;
  const x = api.timeToCoordinate(point.time);
  const y = api.priceToCoordinate(point.price);
  if (x == null || y == null) return null;
  const stroke = shapeStroke(shape);
  const selected = selectedId === shape.id;

  return (
    <g key={shape.id}>
      <text
        x={x + 6}
        y={y - 6}
        fill={stroke}
        fontSize={12}
        fontWeight={selected ? 700 : 500}
        className={interactive ? "pointer-events-auto" : "pointer-events-none"}
        style={{ cursor: interactive ? "pointer" : "default" }}
        onPointerDown={(e) => {
          if (!interactive || shape.locked) return;
          e.stopPropagation();
          select(shape.id);
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            kind: "point",
            shapeId: shape.id,
            index: 0,
            points: shape.points.slice(),
            before: shapeFeedbackSnapshot(shape),
          };
        }}
      >
        {shape.label}
      </text>
    </g>
  );
}

function shapeStroke(shape: PatternShape): string {
  if (shape.status === "preview") return PREVIEW_STROKE;
  if (shape.source === "human") return HUMAN_STROKE;
  return COMMITTED_STROKE;
}

function renderZone(
  shape: PatternShape,
  api: ChartCoordinateApi,
  paneWidth: number,
  selectedId: string | null,
  dragRef: MutableRefObject<DragState | null>,
  interactive: boolean,
) {
  const rect = mapZoneToRect(shape, api, paneWidth);
  if (!rect || rect.height <= 0) return null;
  const stroke = shapeStroke(shape);
  const dash = shape.status === "preview" ? "6 4" : undefined;
  const selected = selectedId === shape.id;

  return (
    <g key={shape.id}>
      <rect
        x={rect.x}
        y={rect.y}
        width={rect.width}
        height={rect.height}
        fill={ZONE_FILL}
        stroke={stroke}
        strokeWidth={selected ? 2 : 1}
        strokeDasharray={dash}
        className="pointer-events-none"
      />
      {interactive && selected && shape.priceHigh != null && shape.priceLow != null && (
        <>
          <circle
            cx={rect.x + rect.width / 2}
            cy={rect.y}
            r={NODE_HIT_R}
            fill={stroke}
            stroke="#0b0e14"
            strokeWidth={1}
            className="pointer-events-auto"
            style={{ cursor: "ns-resize" }}
            onPointerDown={(e) => {
              if (shape.locked) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                kind: "zone-edge",
                shapeId: shape.id,
                edge: "high",
                low: shape.priceLow!,
                high: shape.priceHigh!,
                before: shapeFeedbackSnapshot(shape),
              };
            }}
          />
          <circle
            cx={rect.x + rect.width / 2}
            cy={rect.y + rect.height}
            r={NODE_HIT_R}
            fill={stroke}
            stroke="#0b0e14"
            strokeWidth={1}
            className="pointer-events-auto"
            style={{ cursor: "ns-resize" }}
            onPointerDown={(e) => {
              if (shape.locked) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                kind: "zone-edge",
                shapeId: shape.id,
                edge: "low",
                low: shape.priceLow!,
                high: shape.priceHigh!,
                before: shapeFeedbackSnapshot(shape),
              };
            }}
          />
        </>
      )}
    </g>
  );
}

function renderPath(
  shape: PatternShape,
  api: ChartCoordinateApi,
  paneWidth: number,
  selectedId: string | null,
  dragRef: MutableRefObject<DragState | null>,
  select: (id: string | null) => void,
  interactive: boolean,
) {
  const pixels = mapShapeToPixels(shape, api);
  if (pixels.length < 2) return null;
  const stroke = shapeStroke(shape);
  const dash = shape.status === "preview" ? "6 4" : undefined;
  const selected = selectedId === shape.id;
  let d: string;
  if (shape.kind === "trendline" && shape.extend && shape.extend !== "none") {
    const seg = extendedTrendlineEndpoints(pixels[0]!, pixels[1]!, paneWidth, shape.extend);
    d = `M ${seg.x1} ${seg.y1} L ${seg.x2} ${seg.y2}`;
  } else if (shape.kind === "trendline") {
    const seg = extendedTrendlineEndpoints(pixels[0]!, pixels[1]!, paneWidth, null);
    d = `M ${seg.x1} ${seg.y1} L ${seg.x2} ${seg.y2}`;
  } else {
    d = pixels.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  }

  return (
    <g key={shape.id}>
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={selected ? 2.5 : 1.5}
        strokeDasharray={dash}
        className={interactive ? "pointer-events-auto" : "pointer-events-none"}
        style={{ cursor: interactive ? "pointer" : "default" }}
        onPointerDown={(e) => {
          if (!interactive) return;
          e.stopPropagation();
          select(shape.id);
        }}
      />
      {pixels.map((p, index) => (
        <circle
          key={`${shape.id}-${index}`}
          cx={p.x}
          cy={p.y}
          r={Math.max(NODE_R, NODE_HIT_R)}
          fill={selected ? stroke : "transparent"}
          stroke={stroke}
          strokeWidth={1.5}
          className={interactive ? "pointer-events-auto" : "pointer-events-none"}
          style={{ cursor: interactive ? (selected ? "grab" : "pointer") : "default" }}
          onPointerDown={(e) => {
            if (!interactive || shape.locked) return;
            e.stopPropagation();
            select(shape.id);
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = {
              kind: "point",
              shapeId: shape.id,
              index,
              points: shape.points.slice(),
              before: shapeFeedbackSnapshot(shape),
            };
          }}
        />
      ))}
    </g>
  );
}
