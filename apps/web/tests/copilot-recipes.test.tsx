import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotRecipes } from "../components/copilot-recipes";
import { createCopilotApi } from "../lib/copilot-api";
import type { AnalyzeIntent, RecipePublic } from "../lib/copilot-schema";

const SAMPLE_INTENT: AnalyzeIntent = {
  style: "classic",
  requested_pattern: "symmetrical_triangle",
  horizon: "swing",
};

const SAMPLE_RECIPE: RecipePublic = {
  id: "recipe-1",
  name: "Tam giác",
  intent: SAMPLE_INTENT,
  prompt: "Tìm tam giác trên chart hiện tại",
};

describe("CopilotRecipes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs a saved recipe via session intent and send without a symbol argument", async () => {
    const recipes: RecipePublic[] = [SAMPLE_RECIPE];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/v1/copilot/recipes") && method === "GET") {
        return new Response(JSON.stringify(recipes), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const api = createCopilotApi({ fetchImpl, baseUrl: "http://copilot.test" });
    const setSessionIntent = vi.fn(async () => undefined);
    const send = vi.fn();

    const { rerender } = render(
      <CopilotRecipes
        api={api}
        symbol="BTCUSDT"
        sessionIntent={SAMPLE_INTENT}
        prompt="draft prompt"
        setSessionIntent={setSessionIntent}
        send={send}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: SAMPLE_RECIPE.name })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: SAMPLE_RECIPE.name }));

    await waitFor(() => {
      expect(setSessionIntent).toHaveBeenCalledWith(expect.objectContaining(SAMPLE_INTENT));
      expect(send).toHaveBeenCalledWith(SAMPLE_RECIPE.prompt);
    });

    setSessionIntent.mockClear();
    send.mockClear();

    rerender(
      <CopilotRecipes
        api={api}
        symbol="ETHUSDT"
        sessionIntent={SAMPLE_INTENT}
        prompt="draft prompt"
        setSessionIntent={setSessionIntent}
        send={send}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: SAMPLE_RECIPE.name }));

    await waitFor(() => {
      expect(setSessionIntent).toHaveBeenCalledWith(expect.objectContaining(SAMPLE_INTENT));
      expect(send).toHaveBeenCalledWith(SAMPLE_RECIPE.prompt);
    });
  });
});