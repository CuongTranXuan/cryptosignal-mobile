"use client";

import { useCallback, useEffect, useState } from "react";
import type { CopilotApiClient } from "../lib/copilot-api";
import { DEFAULT_ANALYZE_INTENT } from "../lib/copilot-chart-ai";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const runRecipe = (recipe: RecipePublic) => {
    void setSessionIntent(recipe.intent).then(() => send(recipe.prompt));
  };

  const onSave = () => {
    const trimmedName = name.trim();
    const trimmedPrompt = prompt.trim();
    if (!trimmedName || !trimmedPrompt || busy || disabled) return;
    const intent = sessionIntent ?? DEFAULT_ANALYZE_INTENT;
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