import type { Interval, PatternShape } from "./pattern-shape";
import type { ShapeDrawTool } from "./stores/draw-tool-store";

type Point = PatternShape["points"][number];

export function newHumanShapeId(kind: PatternShape["kind"]): string {
  return `human_${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function buildHumanShape(args: {
  tool: ShapeDrawTool;
  points: Point[];
  label?: string;
  symbol: string;
  interval: Interval;
}): PatternShape | null {
  const { tool, points, label, symbol, interval } = args;
  if (tool === "text") {
    if (points.length !== 1) return null;
    const trimmed = label?.trim();
    if (!trimmed) return null;
    return {
      id: newHumanShapeId("text"),
      symbol,
      interval,
      kind: "text",
      name: "Text note",
      status: "committed",
      source: "human",
      confidence: 1,
      points,
      priceLow: null,
      priceHigh: null,
      label: trimmed,
    };
  }
  if (tool === "trendline" || tool === "hline" || tool === "ray") {
    if (points.length !== 2) return null;
    let outPoints = points;
    let extend: PatternShape["extend"] | undefined;
    if (tool === "hline") {
      const price = points[0]!.price;
      outPoints = [
        { time: points[0]!.time, price },
        { time: points[1]!.time, price },
      ];
      extend = "both";
    } else if (tool === "ray") {
      extend = "right";
    }
    return {
      id: newHumanShapeId("trendline"),
      symbol,
      interval,
      kind: "trendline",
      name:
        tool === "hline" ? "Horizontal line" : tool === "ray" ? "Ray" : "Human trendline",
      status: "committed",
      source: "human",
      confidence: 1,
      points: outPoints,
      priceLow: null,
      priceHigh: null,
      ...(extend != null ? { extend } : {}),
    };
  }
  if (tool === "polyline") {
    if (points.length < 3) return null;
    return {
      id: newHumanShapeId("polyline"),
      symbol,
      interval,
      kind: "polyline",
      name: "Human polyline",
      status: "committed",
      source: "human",
      confidence: 1,
      points,
      priceLow: null,
      priceHigh: null,
    };
  }
  // zone: two corners → time span + price band
  if (points.length !== 2) return null;
  const [a, b] = points;
  const priceLow = Math.min(a.price, b.price);
  const priceHigh = Math.max(a.price, b.price);
  if (!(priceLow < priceHigh)) return null;
  return {
    id: newHumanShapeId("zone"),
    symbol,
    interval,
    kind: "zone",
    name: "Human zone",
    status: "committed",
    source: "human",
    confidence: 1,
    points: [a, b],
    priceLow,
    priceHigh,
  };
}

export function shouldAutoCommit(tool: ShapeDrawTool | "measure", pointCount: number): boolean {
  if (tool === "text") return pointCount >= 1;
  if (tool === "trendline" || tool === "hline" || tool === "ray" || tool === "zone") {
    return pointCount >= 2;
  }
  return false;
}
