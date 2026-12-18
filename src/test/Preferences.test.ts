import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialPreferences, usePreferences, type Channel } from "../lib/usePreferences";

beforeEach(() => { localStorage.clear(); window.history.replaceState({}, "", "/air"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("preferences preserve legacy privacy and tolerate malformed storage", () => {
  it("recalls the digital deck and still honours links to every earlier era", () => {
    localStorage.setItem("patefona:prefs", JSON.stringify({ skin: "classic", channel: "radio" }));
    expect(initialPreferences().skin).toBe("classic");
    for (const skin of ["plain", "tr1948", "ap1926"]) {
      window.history.replaceState({}, "", "/air?skin=" + skin);
      expect(initialPreferences().skin).toBe(skin);
    }
  });

  it.each(["null", "[]", "invalid JSON", '"string"', '{"lang":"xx","channel":"unknown","theme":{}}'])("uses valid defaults for %s", (stored) => {
    localStorage.setItem("patefona:prefs", stored);
    expect(initialPreferences()).toEqual({ lang: "ru", theme: "light", variant: "atelier", skin: "tr1948", channel: "radio" });
  });

  it("takes only valid query overrides and carries forward existing individual preferences", () => {
    localStorage.setItem("patefona:lang", '"en"');
    localStorage.setItem("patefona:theme", '"dark"');
    localStorage.setItem("patefona:prefs", JSON.stringify({ channel: "kids", variant: "console" }));
    window.history.replaceState({}, "", "/air?lang=ru&channel=unknown&skin=ap1926");
    expect(initialPreferences()).toEqual({ lang: "ru", theme: "dark", channel: "kids", variant: "console", skin: "ap1926" });
  });

  it("does not write storage on a passive visit, and saves an explicit selection", () => {
    const write = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(usePreferences);
    expect(write).not.toHaveBeenCalled();
    act(() => result.current.setTheme("dark"));
    expect(JSON.parse(localStorage.getItem("patefona:prefs")!)).toMatchObject({ theme: "dark", channel: "radio" });
  });

  it.each<[string, Channel]>([
    ["/#kids", "kids"],
    ["/#tv/aaaaaaaaaaa?t=20", "tv"],
    ["/?channel=radio#kids", "radio"],
    ["/?channel=invalid#kids", "kids"],
  ])("initializes the legacy link %s without turning its normalization into a saved selection", (url, channel) => {
    window.history.replaceState({}, "", url);
    const write = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(usePreferences);
    expect(result.current.channel).toBe(channel);
    // The normalized Air URL carries this same channel; it must remain passive.
    act(() => result.current.setChannel(channel));
    expect(write).not.toHaveBeenCalled();
  });

  it("updates language on a passive route change without rewriting a previous explicit choice", () => {
    const { result, rerender } = renderHook((lang: string) => usePreferences(lang), { initialProps: "ru" });
    act(() => result.current.setTheme("dark"));
    const saved = localStorage.getItem("patefona:prefs");
    const write = vi.spyOn(Storage.prototype, "setItem");
    rerender("en");
    expect(result.current.lang).toBe("en");
    expect(write).not.toHaveBeenCalled();
    expect(localStorage.getItem("patefona:prefs")).toBe(saved);
    rerender("invalid");
    expect(result.current.lang).toBe("en");
  });

  it("still changes UI preferences when private-mode storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("Unavailable", "SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Unavailable", "SecurityError"); });
    const { result } = renderHook(usePreferences);
    act(() => result.current.setLang("en"));
    expect(result.current.lang).toBe("en");
  });
});
