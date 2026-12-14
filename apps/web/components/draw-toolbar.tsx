"use client";

import { useDrawToolStore, type DrawTool } from "../lib/stores/draw-tool-store";
import { useShapeStore } from "../lib/stores/shape-store";

const TOOLS: { id: DrawTool; label: string; title: string }[] = [
  { id: "none", label: "Select", title: "Select / pan (no draw)" },
  { id: "trendline", label: "Trend", title: "Trendline — click 2 points" },
  { id: "hline", label: "Hline", title: "Horizontal line — click 2 points on one level" },
  { id: "ray", label: "Ray", title: "Ray — click 2 points, extends right" },
  { id: "polyline", label: "Poly", title: "Polyline — click points, Finish when >= 3" },
  { id: "zone", label: "Zone", title: "Zone — click 2 corners" },
  { id: "text", label: "Chữ", title: "Text — enter label, then click the chart" },
  { id: "measure", label: "Đo", title: "Measure — drag to see price delta (not saved)" },
];

type DrawToolbarProps = {
  onFinishPolyline?: () => void;
  magnetOn: boolean;
  onMagnetChange: (on: boolean) => void;
  textLabel: string;
  onTextLabelChange: (value: string) => void;
};

export function DrawToolbar({
  onFinishPolyline,
  magnetOn,
  onMagnetChange,
  textLabel,
  onTextLabelChange,
}: DrawToolbarProps) {
  const tool = useDrawToolStore((s) => s.tool);
  const draftPoints = useDrawToolStore((s) => s.draftPoints);
  const setTool = useDrawToolStore((s) => s.setTool);
  const clearDraft = useDrawToolStore((s) => s.clearDraft);
  const undoDraftPoint = useDrawToolStore((s) => s.undoDraftPoint);
  const selectedId = useShapeStore((s) => s.selectedId);
  const shapes = useShapeStore((s) => s.shapes);
  const remove = useShapeStore((s) => s.remove);
  const patchFlags = useShapeStore((s) => s.patchFlags);

  const selected = selectedId ? shapes.find((s) => s.id === selectedId) : null;

  return (
    <div
      role="toolbar"
      aria-label="Draw tools"
      className="pointer-events-auto absolute right-3 top-3 z-30 flex max-w-[min(100vw-1.5rem,42rem)] flex-wrap items-center gap-1.5 rounded-md border-2 border-[#f0b90b] bg-[#0b0e14] px-2 py-1.5 text-xs shadow-[0_0_0_1px_rgba(240,185,11,0.35),0_8px_24px_rgba(0,0,0,0.55)]"
    >
      <span className="mr-1 rounded bg-[#f0b90b] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0b0e14]">
        Draw
      </span>
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          title={t.title}
          onClick={() => setTool(t.id)}
          className={`rounded px-2.5 py-1 font-semibold transition ${
            tool === t.id
              ? "bg-[#f0b90b] text-[#0b0e14]"
              : "bg-[#1e2329] text-[#eaecef] hover:bg-[#2b313a]"
          }`}
        >
          {t.label}
        </button>
      ))}
      <button
        type="button"
        title="Magnet — snap to candle OHLC"
        onClick={() => onMagnetChange(!magnetOn)}
        className={`rounded px-2.5 py-1 font-semibold transition ${
          magnetOn
            ? "bg-[#f0b90b] text-[#0b0e14]"
            : "bg-[#1e2329] text-[#eaecef] hover:bg-[#2b313a]"
        }`}
      >
        Magnet
      </button>
      {tool === "text" && (
        <input
          type="text"
          value={textLabel}
          onChange={(e) => onTextLabelChange(e.target.value)}
          placeholder="Nhãn văn bản"
          aria-label="Text label"
          className="min-w-[8rem] max-w-[12rem] rounded border border-[#2b313a] bg-[#1e2329] px-2 py-1 text-[#eaecef] outline-none focus:border-[#f0b90b]"
        />
      )}
      {tool === "polyline" && draftPoints.length >= 3 && (
        <button
          type="button"
          onClick={() => onFinishPolyline?.()}
          className="rounded bg-[#0ecb81] px-2.5 py-1 font-semibold text-[#0b0e14]"
        >
          Finish
        </button>
      )}
      {draftPoints.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => undoDraftPoint()}
            className="rounded bg-[#1e2329] px-2 py-1 font-medium text-[#eaecef] hover:bg-[#2b313a]"
          >
            Undo
          </button>
          <button
            type="button"
            onClick={() => clearDraft()}
            className="rounded bg-[#1e2329] px-2 py-1 font-medium text-[#eaecef] hover:bg-[#2b313a]"
          >
            Cancel
          </button>
        </>
      )}
      {tool === "none" && selectedId && selected && (
        <>
          <button
            type="button"
            title={selected.locked ? "Unlock shape" : "Lock shape"}
            onClick={() => patchFlags(selectedId, { locked: !selected.locked })}
            className={`rounded px-2 py-1 font-medium hover:bg-[#2b313a] ${
              selected.locked ? "bg-[#f0b90b] text-[#0b0e14]" : "bg-[#1e2329] text-[#eaecef]"
            }`}
          >
            Lock
          </button>
          <button
            type="button"
            title={selected.hidden ? "Show shape" : "Hide shape"}
            onClick={() => patchFlags(selectedId, { hidden: !selected.hidden })}
            className={`rounded px-2 py-1 font-medium hover:bg-[#2b313a] ${
              selected.hidden ? "bg-[#f0b90b] text-[#0b0e14]" : "bg-[#1e2329] text-[#eaecef]"
            }`}
          >
            Hide
          </button>
          <button
            type="button"
            onClick={() => remove(selectedId)}
            className="rounded bg-[#1e2329] px-2 py-1 font-medium text-[#f6465d] hover:bg-[#2b313a]"
          >
            Delete
          </button>
        </>
      )}
      {tool !== "none" && tool !== "measure" && (
        <span className="ml-1 max-w-[9rem] truncate text-[10px] font-medium text-[#f0b90b]">
          {(tool === "trendline" || tool === "hline" || tool === "ray") && `${draftPoints.length}/2 clicks`}
          {tool === "polyline" && `${draftPoints.length} pts · Finish when ≥3`}
          {tool === "zone" && `${draftPoints.length}/2 corners`}
          {tool === "text" && (textLabel.trim() ? "click to place" : "enter label first")}
        </span>
      )}
      {tool === "measure" && (
        <span className="ml-1 text-[10px] font-medium text-[#f0b90b]">drag to measure</span>
      )}
    </div>
  );
}