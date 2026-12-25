import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import { App } from "../App";
import type { Prefs } from "../lib/usePreferences";

const receiverPreferences: { current?: Prefs } = {};

// Playback itself is exercised by playback.test.tsx and the browser audio test.
// Isolating it here makes shell, route guards and OS theme events independent of
// live stream state and detached HTMLAudioElements.
vi.mock("../views/AirView", () => ({
  AirView: ({ prefs }: { prefs: Prefs }) => {
    receiverPreferences.current = prefs;
    return <section data-testid="broadcast" data-channel={prefs.channel}>Broadcast</section>;
  },
}));

function renderApp() {
  return render(<BrowserRouter><App /></BrowserRouter>);
}
beforeEach(() => {
  localStorage.clear(); window.history.replaceState({}, "", "/air?lang=en");
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent() { return true; },
  })) as typeof window.matchMedia;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("React shell and calm-UI contracts", () => {
  it("keeps the selected channel when a language change precedes the next router render", () => {
    window.history.replaceState({}, "", "/air?lang=en&skin=classic&channel=radio#main");
    renderApp();
    const controls = receiverPreferences.current!;

    act(() => {
      controls.setChannel("kids");
      expect(new URLSearchParams(location.search).get("channel")).toBe("kids");
      // The address changed, but these controls still belong to the previous render.
      controls.setLang("ru");
    });

    expect(new URLSearchParams(location.search).get("channel")).toBe("kids");
    expect(new URLSearchParams(location.search).get("lang")).toBe("ru");
    expect(location.hash).toBe("#main");
    expect(screen.getByTestId("broadcast")).toHaveAttribute("data-channel", "kids");
    expect(document.documentElement).toHaveAttribute("lang", "ru");
  });

  it("opens a digital deck link passively and saves the selected era without losing the channel or anchor", () => {
    window.history.replaceState({}, "", "/air?lang=en&skin=classic&channel=kids#main");
    renderApp();
    expect(document.documentElement).toHaveAttribute("data-skin", "classic");
    const deck = screen.getByRole("radio", { name: "Digital deck 1998" });
    expect(deck).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("patefona:prefs")).toBeNull();
    act(() => screen.getByRole("radio", { name: "Plain player" }).click());
    expect(new URLSearchParams(location.search).get("skin")).toBe("plain");
    act(() => deck.click());
    expect(JSON.parse(localStorage.getItem("patefona:prefs")!)).toMatchObject({ channel: "kids", skin: "classic" });
    expect(location.hash).toBe("#main");
    expect(new URLSearchParams(location.search).get("channel")).toBe("kids");
  });

  it.each([["/zh-hans/", "zh-Hans"], ["/hi/", "hi"]])("serves %s over conflicting saved and query language without persisting a visit", async (path, lang) => {
    const saved = JSON.stringify({ lang: "en", theme: "dark", variant: "console", skin: "ap1926", channel: "kids" });
    localStorage.setItem("patefona:prefs", saved);
    const write = vi.spyOn(Storage.prototype, "setItem");
    window.history.replaceState({}, "", `${path}?lang=ru`);
    renderApp();
    expect(document.documentElement).toHaveAttribute("lang", lang);
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(screen.getByTestId("broadcast")).toHaveAttribute("data-channel", "kids");
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", `https://patefona.com${path}`);
    expect(document.querySelectorAll('link[rel="alternate"][hreflang]')).toHaveLength(5);
    expect(write).not.toHaveBeenCalled();
    expect(localStorage.getItem("patefona:prefs")).toBe(saved);
  });
  it("provides a labelled brand, main landmark, footer and six permanent route links", () => {
    renderApp();
    expect(screen.getByRole("link", { name: "Patefona" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    for (const route of ["air", "shelf", "find", "about", "studio", "showcase"]) {
      expect(document.querySelector(`nav a[href="/${route}"]`)).toBeTruthy();
    }
    expect(document.querySelector('nav a[href^="/hanukkah"]')).toBeNull();
    expect(screen.getByTestId("broadcast")).toHaveAttribute("data-channel", "radio");
    expect(document.querySelector('script[src*="analytics"]')).toBeNull();
  });

  it.each([
    ["2026-12-10T15:00:00Z", "?lang=ru"],
    ["2026-12-12T15:16:00Z", "?lang=en&hn=preview&hn-lights=8"],
  ])("keeps the broadcast free of seasonal links and decorations at %s with %s", (date, search) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(date));
    window.history.replaceState({}, "", `/air${search}`);
    renderApp();
    expect(document.querySelector('.hn-decor, a[href^="/hanukkah"]')).toBeNull();
  });

  it("follows system theme changes and removes its listener on unmount", () => {
    window.history.replaceState({}, "", "/air?lang=en&theme=system");
    let change: (() => void) | undefined;
    const media = {
      matches: true, media: "(prefers-color-scheme: dark)", onchange: null,
      addEventListener: vi.fn((_event: string, listener: () => void) => { change = listener; }),
      removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    };
    vi.spyOn(window, "matchMedia").mockReturnValue(media as unknown as MediaQueryList);
    const { unmount } = renderApp();
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    act(() => { media.matches = false; change?.(); });
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    unmount();
    expect(media.removeEventListener).toHaveBeenCalledWith("change", change);
  });

  it.each(["showcase", "studio"])("keeps the Kids channel out of /%s and its adult footer links", (route) => {
    window.history.replaceState({}, "", `/${route}?channel=kids&lang=en`);
    renderApp();
    expect(window.location.pathname).toBe("/air");
    expect(screen.getByTestId("broadcast")).toHaveAttribute("data-channel", "kids");
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.queryByRole("link", { name: /Showcase|Control Room/i })).not.toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toHaveTextContent("0+");
  });
});
