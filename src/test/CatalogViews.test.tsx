import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { ShelfView } from "../views/ShelfView";
import { FindView } from "../views/FindView";
import { I18N } from "../lib/i18n-full.ts";
import { localizePlaylist } from "../lib/i18nCatalog.ts";
import catalog from "../../public/data/catalog.json";
import { jsonResponse, makePrefs, renderRoute } from "./helpers";

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(catalog))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Shelf and Find consume the real read-only catalogue", () => {
  it("renders all 31 playlists using their keys and localized copy", async () => {
    const { container } = renderRoute(<ShelfView prefs={makePrefs()} />);
    await waitFor(() => expect(container.querySelectorAll(".tile")).toHaveLength(31));
    for (const playlist of catalog.playlists) {
      const tile = container.querySelector(`a[href="/shelf/${playlist.key}"]`);
      expect(tile).toHaveTextContent(localizePlaylist(playlist, "en").name);
    }
    expect(container.innerHTML).not.toContain("/shelf/undefined");
  });

  it("resolves a playlist by key into its video records and selectable scene links", async () => {
    const prefs = makePrefs();
    const { container } = renderRoute(<Routes><Route path="/shelf/:id" element={<ShelfView prefs={prefs} />} /><Route path="/air" element={<p>Selected track</p>} /></Routes>, "/shelf/OST1");
    const first = catalog.playlists[0];
    await screen.findByRole("heading", { name: localizePlaylist(first, "en").name, level: 1 });
    expect(container.querySelectorAll(".tracks .track")).toHaveLength(first.ids.length);
    const playable = container.querySelector<HTMLAnchorElement>('.tracks a[href*="video="]')!;
    expect(playable.href).toContain("channel=tv");
    fireEvent.click(playable);
    expect(prefs.setChannel).toHaveBeenCalledWith("tv");
  });

  it("finds English author names even when the canonical data is Russian, then shows zero results", async () => {
    const { container } = renderRoute(<FindView prefs={makePrefs()} />);
    await waitFor(() => expect(container.querySelector(".find-status")).toBeNull());
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Kafka" } });
    fireEvent.submit(container.querySelector("form")!);
    expect(container.querySelectorAll(".find-result").length).toBeGreaterThan(0);
    expect(container.querySelector(".archive-hits")).toHaveTextContent("Kafka");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzzz-no-such-book-9999" } });
    fireEvent.submit(container.querySelector("form")!);
    expect(container.querySelectorAll(".find-result")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent(I18N.en.findEmpty(720));
  });

  it("shows a request failure and recovers after retry without altering catalogue data", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(jsonResponse({}, 503)).mockResolvedValue(jsonResponse(catalog));
    vi.stubGlobal("fetch", fetch);
    const { container } = renderRoute(<ShelfView prefs={makePrefs()} />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: I18N.en.studioRefreshBtn }));
    await waitFor(() => expect(container.querySelectorAll(".tile")).toHaveLength(31));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
