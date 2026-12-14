import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { HanukkahView } from "../views/HanukkahView";
import { makePrefs, renderRoute } from "./helpers";

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, "", "/hanukkah");
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const preview = "/hanukkah?hn=preview&hn-lights=8";

describe("Hanukkah gallery React contract", () => {
  it.each(["", "?hn-lights=8", "?hn=off&hn-lights=8"])("keeps the archive undecorated for /hanukkah%s", (search) => {
    localStorage.setItem("pf:hn:hidden", "0");
    const path = `/hanukkah${search}#shellac`;
    window.history.replaceState({}, "", path);
    const { container } = renderRoute(<HanukkahView prefs={makePrefs()} />, path);
    expect(screen.getAllByRole("tab")).toHaveLength(10);
    expect(screen.getByRole("tabpanel")).toHaveAttribute("data-scene", "shellac");
    expect(container.querySelector(".hn-toggle, .hn-garland, .hn-exhibit-lamp, .hn-object, .hn-exhibit-decorations, .hn-memo, .hn-footer")).toBeNull();
  });

  it("allows an explicit gallery preview with a selected night", () => {
    renderRoute(<HanukkahView prefs={makePrefs()} />, "/hanukkah?hn=preview&hn-lights=2");
    expect(screen.getByRole("img", { name: "2 of 8 lights" })).toBeInTheDocument();
  });

  it("keeps all ten exhibits keyboard accessible and numbers the tubes right to left", () => {
    const { container } = renderRoute(<HanukkahView prefs={makePrefs()} />, preview);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(10);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect([...container.querySelectorAll(".hn-tube small")].map((node) => node.textContent)).toEqual(["08", "07", "06", "05", "S", "04", "03", "02", "01"]);
    expect(container.querySelectorAll(".hn-lit")).toHaveLength(9);
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(tabs[9]).toHaveAttribute("aria-selected", "true");
    expect(tabs[9]).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveAttribute("data-scene", "end");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.click(container.querySelector("#exhibit-action")!);
    expect(container.querySelector("#exhibit-result")).toHaveTextContent("Haifa calling. Is anyone still listening?");
    fireEvent.click(container.querySelector("#exhibit-action")!);
    expect(container.querySelector("#exhibit-result")).toHaveTextContent("The request was for another hour of broadcasting.");
  });

  it("plays the sound exhibit only after its action and closes AudioContext on unmount", async () => {
    const frequencies: number[] = [];
    const starts = vi.fn();
    const close = vi.fn(async () => {});
    class TestAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      close = close;
      resume = vi.fn(async () => {});
      createOscillator() {
        return {
          type: "sine", frequency: { set value(value: number) { frequencies.push(value); } },
          connect: (gain: unknown) => gain, disconnect: vi.fn(), start: starts, stop: vi.fn(), onended: null,
        };
      }
      createGain() {
        return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
      }
    }
    vi.stubGlobal("AudioContext", TestAudioContext);
    const { container, unmount } = renderRoute(<HanukkahView prefs={makePrefs()} />);
    expect(starts).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("tab")[2]);
    expect(starts).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector("#exhibit-action")!);
    expect(frequencies).toEqual([196, 233, 294, 262]);
    expect(starts).toHaveBeenCalledTimes(4);
    unmount();
    expect(close).toHaveBeenCalledOnce();
  });

  it("retains the independent decoration preference", () => {
    const { container } = renderRoute(<HanukkahView prefs={makePrefs({ lang: "ru" })} />, preview);
    fireEvent.click(screen.getByRole("button", { name: "Скрыть украшения" }));
    expect(localStorage.getItem("pf:hn:hidden")).toBe("1");
    expect(container.querySelector(".hn-garland")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(10);
    expect(container.querySelectorAll(".hn-tube")).toHaveLength(9);
  });
});
