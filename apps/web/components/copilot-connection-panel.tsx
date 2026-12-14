"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { CopilotApiClient } from "../lib/copilot-api";
import type { ConnectionPreset, ConnectionPublic } from "../lib/copilot-schema";

type CopilotConnectionPanelProps = {
  api: CopilotApiClient;
  open: boolean;
  onClose: () => void;
};

export function CopilotConnectionPanel({ api, open, onClose }: CopilotConnectionPanelProps) {
  const titleId = useId();
  const [presets, setPresets] = useState<ConnectionPreset[]>([]);
  const [connections, setConnections] = useState<ConnectionPublic[]>([]);
  const [presetId, setPresetId] = useState("");
  const [style, setStyle] = useState<"openai" | "anthropic">("openai");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [presetRows, connRows] = await Promise.all([
      api.fetchConnectionPresets(),
      api.listConnections(),
    ]);
    setPresets(presetRows);
    setConnections(connRows);
    if (!presetId && presetRows[0]) {
      setPresetId(presetRows[0].id);
      setStyle(presetRows[0].style);
      setBaseUrl(presetRows[0].base_url);
    }
  }, [api, presetId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        setError(null);
        await reload();
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, reload]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const onPresetChange = (id: string) => {
    setPresetId(id);
    const row = presets.find((p) => p.id === id);
    if (row) {
      setStyle(row.style);
      setBaseUrl(row.base_url);
    }
  };

  const onSave = async () => {
    if (!apiKey.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.createConnection({
        preset: presetId,
        style,
        base_url: baseUrl,
        api_key: apiKey,
        label: label.trim() || presetId,
      });
      setApiKey("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteConnection(id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-labelledby={titleId}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded border border-[#2b313a] bg-[#1e2329] p-4 text-[#eaecef] shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-sm font-semibold">
            Kết nối nhà cung cấp
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-[#848e9c] hover:text-white"
            aria-label="Đóng"
          >
            ×
          </button>
        </div>

        {error && <p className="mb-2 text-xs text-[#f6465d]">{error}</p>}

        <div className="grid gap-2 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-[#848e9c]">Preset</span>
            <select
              value={presetId}
              onChange={(e) => onPresetChange(e.target.value)}
              className="rounded border border-[#2b313a] bg-[#14161a] px-2 py-1"
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#848e9c]">Base URL</span>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="rounded border border-[#2b313a] bg-[#14161a] px-2 py-1 font-[family-name:var(--font-plex-mono)]"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#848e9c]">Style</span>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as "openai" | "anthropic")}
              className="rounded border border-[#2b313a] bg-[#14161a] px-2 py-1"
            >
              <option value="openai">openai</option>
              <option value="anthropic">anthropic</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#848e9c]">API key</span>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
              className="rounded border border-[#2b313a] bg-[#14161a] px-2 py-1"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#848e9c]">Nhãn</span>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="rounded border border-[#2b313a] bg-[#14161a] px-2 py-1"
            />
          </label>
          <button
            type="button"
            disabled={busy || !apiKey.trim()}
            onClick={() => void onSave()}
            className="mt-1 rounded border border-[#f0b90b] px-3 py-1.5 text-[#f0b90b] hover:bg-[#f0b90b]/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Lưu
          </button>
        </div>

        <ul className="mt-4 space-y-2 border-t border-[#2b313a] pt-3">
          {connections.length === 0 && (
            <li className="text-[11px] text-[#848e9c]">Chưa có kết nối nào.</li>
          )}
          {connections.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between gap-2 rounded bg-[#14161a] px-2 py-1.5"
            >
              <div title={c.id}>
                <span className="font-medium">{c.label}</span>
                <span className="ml-2 text-[#848e9c]">
                  {c.preset} · …{c.key_last4}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDelete(c.id)}
                className="text-[11px] text-[#f6465d] hover:underline disabled:opacity-50"
              >
                Xóa
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}