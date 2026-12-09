import { afterEach, describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { ShowcaseView, Cc0DatasetCard } from "../views/ShowcaseView";
import { I18N } from "../lib/i18n-full.ts";
import showcase from "../../public/data/showcase.json";
import { jsonResponse, makePrefs, renderRoute } from "./helpers";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("Showcase catalogue and hosted media contract", () => {
  it("renders all 48 bilingual items without fetching media until requested", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(showcase)));
    const { container } = renderRoute(<ShowcaseView prefs={makePrefs()} />);
    await waitFor(() => expect(container.querySelectorAll(".sc-card")).toHaveLength(48));
    expect(container.querySelectorAll('.sc-script[lang="ru"]')).toHaveLength(48);
    expect(container.querySelectorAll('.sc-script[lang="en"]')).toHaveLength(48);
    for (const media of container.querySelectorAll("audio, video")) {
      expect(media).toHaveAttribute("preload", "none");
      expect(media).toHaveAttribute("controlslist", "nodownload");
      expect(media).not.toHaveAttribute("autoplay");
      expect(media).toHaveAttribute("controls");
    }
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    const clocks = showcase.items.filter((item) => item.kind === "time_signal").length;
    fireEvent.click(screen.getByRole("button", { name: I18N.en.showcaseFilter_clocks(clocks) }));
    expect(container.querySelectorAll(".sc-card")).toHaveLength(clocks);
    expect(container.querySelector('[data-sc-filter="clocks"]')).toHaveAttribute("aria-pressed", "true");
  });

  it("pauses the station and other showcase players when a sample plays", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(showcase)));
    const pauseStation = vi.fn();
    const { container } = renderRoute(<ShowcaseView prefs={makePrefs()} onPauseStation={pauseStation} />);
    await waitFor(() => expect(container.querySelectorAll("audio").length).toBeGreaterThan(1));
    const [first, second] = [...container.querySelectorAll("audio")];
    Object.defineProperty(second, "paused", { configurable: true, value: false });
    const pause = vi.spyOn(second, "pause");
    fireEvent.play(first);
    expect(pauseStation).toHaveBeenCalledOnce();
    expect(pause).toHaveBeenCalledOnce();
  });

  it("generates an escaped CSV from the read-only JSON without requiring a hosted CSV fixture", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Blob", NodeBlob);
    const createObjectURL = vi.fn((_blob: Blob) => "blob:test-csv");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ rows: [{ book: 'A "quoted" book', note: "two\nlines" }] })));
    try {
      renderRoute(<Cc0DatasetCard lang="en" />);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: I18N.en.cc0CsvBtn })); });
      expect(createObjectURL).toHaveBeenCalledOnce();
      const blob = createObjectURL.mock.calls[0][0] as unknown as NodeBlob;
      const csv = await blob.text();
      expect(csv).toBe('book,note\r\n"A ""quoted"" book","two\nlines"\r\n');
      await vi.runAllTimersAsync();
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});
