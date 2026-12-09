import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import type { Prefs } from "../lib/usePreferences";

export function makePrefs(overrides: Partial<Prefs> = {}): Prefs {
  return {
    lang: "en", theme: "light", variant: "atelier", skin: "tr1948", channel: "radio",
    setLang: vi.fn(), setTheme: vi.fn(), setVariant: vi.fn(), setSkin: vi.fn(), setChannel: vi.fn(),
    ...overrides,
  };
}

export function renderRoute(element: ReactElement, path = "/") {
  return render(<MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{element}</MemoryRouter>);
}

export function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}
