import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotConnectionPanel } from "../components/copilot-connection-panel";
import { createCopilotApi } from "../lib/copilot-api";

const SECRET = "super-secret-key-xy";

describe("CopilotConnectionPanel", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves a connection without showing the api key and deletes on request", async () => {
    const deleteCalls: string[] = [];
    const listed: object[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/v1/copilot/connections/presets")) {
        return new Response(
          JSON.stringify([{ id: "openai", style: "openai", base_url: "https://api.openai.com/v1" }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/copilot/connections") && method === "GET") {
        return new Response(JSON.stringify(listed), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/copilot/connections") && method === "POST") {
        const body = JSON.parse(String(init.body)) as { api_key: string; label: string };
        expect(body.api_key).toBe(SECRET);
        const row = {
          id: "conn-1",
          preset: "openai",
          style: "openai",
          base_url: "https://api.openai.com/v1",
          label: body.label,
          enabled: true,
          key_last4: "-xy",
        };
        listed.push(row);
        return new Response(JSON.stringify(row), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/v1/copilot/connections/") && method === "DELETE") {
        deleteCalls.push(url.split("/").pop() ?? "");
        listed.length = 0;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const api = createCopilotApi({ fetchImpl, baseUrl: "http://copilot.test" });
    const { container } = render(
      <CopilotConnectionPanel api={api} open onClose={() => undefined} />,
    );

    await waitFor(() => {
      expect(screen.getByText("openai")).toBeTruthy();
    });

    const keyInput = container.querySelector('input[type="password"]') as HTMLInputElement;
    expect(keyInput).toBeTruthy();
    fireEvent.input(keyInput, { target: { value: SECRET } });
    const textInputs = container.querySelectorAll('input:not([type="password"])');
    fireEvent.change(textInputs[1]!, { target: { value: "Desk" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));

    await waitFor(() => {
      expect(screen.getByText(/-xy/)).toBeTruthy();
    });
    expect(container.textContent).not.toContain(SECRET);
    expect(container.textContent).not.toContain("super-secret");

    fireEvent.click(screen.getByRole("button", { name: "Xóa" }));
    await waitFor(() => {
      expect(deleteCalls).toEqual(["conn-1"]);
    });
  });
});