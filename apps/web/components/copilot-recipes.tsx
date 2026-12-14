"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CopilotApiClient } from "../lib/copilot-api";
import {
  DEFAULT_ANALYZE_INTENT,
  displaySessionIntent,
  labelForPattern,
} from "../lib/copilot-chart-ai";
import type { AnalyzeIntent, RecipePublic } from "../lib/copilot-schema";

type CopilotRecipesProps = {
  api: CopilotApiClient;
  /** Shown chart symbol — recipes rerun on whatever is open; not passed into the run handler. */
  symbol: string;
  sessionIntent: AnalyzeIntent | null;
  prompt: string;
  setSessionIntent: (intent: AnalyzeIntent | null) => Promise<void>;
  send: (text: string) => void;
  disabled?: boolean;
};

export function CopilotRecipes({
  api,
  sessionIntent,
  prompt,
  setSessionIntent,
  send,
  disabled = false,
}: CopilotRecipesProps) {
  const [recipes, setRecipes] = useState<RecipePublic[]>([]);
  const [name, setName] = useState("");
  const [checkedPatternIds, setCheckedPatternIds] = useState<string[]>([]);
  const [styles, setStyles] = useState<{ id: string; patterns: { id: string }[] }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const displayIntent = useMemo(
    () => displaySessionIntent(sessionIntent),
    [sessionIntent],
  );

  const patternOptions = useMemo(() => {
    const entry = styles.find((s) => s.id === displayIntent.style);
    return entry?.patterns ?? [];
  }, [styles, displayIntent.style]);

  const reload = useCallback(async () => {
    const rows = await api.listRecipes();
    setRecipes(rows);
  }, [api]);

  useEffect(() => {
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
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    void api.fetchStyles().then(
      (res) => {
        if (!cancelled) setStyles(res.styles);
      },
      () => {
        if (!cancelled) setStyles([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    setCheckedPatternIds([]);
  }, [displayIntent.style]);

  const runRecipe = (recipe: RecipePublic) => {
    void setSessionIntent(recipe.intent).then(() => send(recipe.prompt));
  };

  const onSave = () => {
    const trimmedName = name.trim();
    const trimmedPrompt = prompt.trim();
    if (!trimmedName || !trimmedPrompt || busy || disabled) return;
    const base = displayIntent ?? DEFAULT_ANALYZE_INTENT;
    const intent: AnalyzeIntent =
      checkedPatternIds.length > 0
        ? {
            ...base,
            pattern_ids: checkedPatternIds.slice(0, 8),
            requested_pattern: undefined,
          }
        : { ...base, pattern_ids: [] };
    setBusy(true);
    setError(null);
    void (async () => {
      try {
        await api.createRecipe({
          name: trimmedName,
          prompt: trimmedPrompt,
          intent,
        });
        setName("");
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    })();
  };

  const saveDisabled = disabled || busy || !name.trim() || !prompt.trim();

  return (
    <div className="flex flex-none flex-col gap-1 border-b border-[#2b313a] p-2">
      <div className="flex gap-1">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Tên công thức"
          disabled={disabled || busy}
          className="min-w-0 flex-1 rounded border border-[#2b313a] bg-[#1e2329] px-2 py-1 text-xs text-white outline-none focus:border-[#f0b90b] disabled:opacity-40"
        />
        <button
          type="button"
          disabled={saveDisabled}
          onClick={onSave}
          className="rounded border border-[#2b313a] px-2 py-1 text-xs text-[#eaecef] hover:border-[#f0b90b] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Lưu
        </button>
      </div>
      {patternOptions.length > 0 && (
        <div className="flex flex-wrap gap-x-2 gap-y-1">
          {patternOptions.map((p) => {
            const checked = checkedPatternIds.includes(p.id);
            return (
              <label
                key={p.id}
                className="flex cursor-pointer items-center gap-1 text-[10px] text-[#848e9c]"
              >
                <input
                  type="checkbox"
                  disabled={disabled || busy}
                  checked={checked}
                  onChange={() => {
                    setCheckedPatternIds((prev) =>
                      checked ? prev.filter((id) => id !== p.id) : [...prev, p.id].slice(0, 8),
                    );
                  }}
                  className="accent-[#f0b90b]"
                />
                {labelForPattern(p.id)}
              </label>
            );
          })}
        </div>
      )}
      {error && (
        <p className="text-[10px] text-[#f6465d]" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        {recipes.map((recipe) => (
          <button
            key={recipe.id}
            type="button"
            disabled={disabled || busy}
            onClick={() => runRecipe(recipe)}
            className="rounded border border-[#2b313a] px-2 py-1 text-xs text-[#eaecef] hover:border-[#f0b90b] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {recipe.name}
          </button>
        ))}
      </div>
    </div>
  );
}