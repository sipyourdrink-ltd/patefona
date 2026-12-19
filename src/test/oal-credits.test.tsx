import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AboutView } from "../views/AboutView";
import { jsonResponse, makePrefs, renderRoute } from "./helpers";

const licence = "EFF Open Audio License 1.0.1";
const terms = "https://web.archive.org/web/20080828055740id_/http://pan.zipcon.net/EFF/oal.html";
const original = "https://www.ibiblio.org/pandora/vorbis/historical_instruments/Chopin_etudes/Book1/etude05.ogg";
const notice = "(O) Chopin — Étude in G-flat major, Op. 10 No. 5. Martha Goldstein (piano), Pandora Records. EFF Open Audio License 1.0.1.";
const renditions = "Patefona offers its individual standard and warm radio renditions under this licence.";

function feed(originalUrl = original) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/data/radio-credits.json"
    ? jsonResponse({ credits: [{ id: "c59d0834197", music: "Chopin — Étude", artist: "Martha Goldstein (piano), Pandora Records",
        licence, licence_url: terms, oal_notice: { original: originalUrl, credit: notice, renditions } }] })
    : new Response(null, { status: 404 })));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["en", "ru"] as const)("shows the original OAL grant, author credit, original copy and rendition terms in %s", async (lang) => {
  feed();
  renderRoute(<AboutView prefs={makePrefs({ lang })} initialTab="credits" />);
  expect(await screen.findByText(notice)).toBeVisible();
  expect(screen.getByRole("link", { name: licence })).toHaveAttribute("href", terms);
  expect(screen.getByRole("link", { name: lang === "ru" ? "Оригинальная запись (Ogg)" : "Original recording (Ogg)" })).toHaveAttribute("href", original);
  expect(screen.getByText(lang === "ru" ? "Patefona распространяет отдельные записи из обычного и лампового эфира по этой же лицензии." : renditions)).toBeVisible();
});

it("keeps the required notice while rejecting an unsafe original-copy link", async () => {
  feed("javascript:alert(1)");
  renderRoute(<AboutView prefs={makePrefs()} initialTab="credits" />);
  expect(await screen.findByText(notice)).toBeVisible();
  expect(screen.queryByRole("link", { name: "Original recording (Ogg)" })).toBeNull();
  expect(screen.getByRole("link", { name: licence })).toHaveAttribute("href", terms);
});
