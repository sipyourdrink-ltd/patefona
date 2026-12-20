import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AboutView } from "../views/AboutView";
import { jsonResponse, makePrefs, renderRoute } from "./helpers";

const licence = "CC BY-SA 2.0";
const licenceUrl = "https://creativecommons.org/licenses/by-sa/2.0/";
const original = "https://www.mit.edu/~21m401/history/2001-fall/Recordings/1-01%20Sinfony%20(Overture).mp3";
const artist = "MIT Concert Choir and concert instrumentalists, William Cutter (conductor)";
const credit = `${artist}. Converted the complete track to Ogg Vorbis by Raul654 (Wikimedia Commons). CC BY-SA 2.0.`;
const historic = "(O) EFF Open Audio License  ";
const renditions = "Patefona offers its individual standard and warm radio renditions under CC BY-SA 2.0.";
const originalTags = { ALBUM: "Händel: Messiah", ARTIST: "MIT Concert Choir, Cutter", COMMENT: historic, DATE: "2001", TITLE: "01 Sinfony" };

function feed(originalUrl = original) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/data/radio-credits.json"
    ? jsonResponse({ credits: [{ id: "cc148b09fec", music: "Handel — Sinfony", artist, licence, licence_url: licenceUrl,
        cc_sa_notice: { original: originalUrl, credit, renditions, track: 1, original_tags: originalTags,
          historic_licence_comment: historic } }] })
    : new Response(null, { status: 404 })));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows the exact CC grant, original recording, converter and retained tags separately", async () => {
  feed();
  renderRoute(<AboutView prefs={makePrefs()} initialTab="credits" />);
  expect(await screen.findByText(credit)).toBeVisible();
  expect(screen.getByRole("link", { name: licence })).toHaveAttribute("href", licenceUrl);
  expect(screen.getByRole("link", { name: "MIT recording (MP3)" })).toHaveAttribute("href", original);
  expect(screen.getByText(renditions)).toBeVisible();
  const tags = screen.getByText("Original Ogg tags").closest("details");
  if (!tags) throw new Error("Original tags group missing");
  for (const value of Object.values(originalTags)) expect(within(tags).getByText(value.trim())).toBeInTheDocument();
  expect(within(tags).getByText("Track")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /EFF Open Audio License/i })).toBeNull();
});

it("displays the CC grant independently of an unsafe original-audio link", async () => {
  feed("javascript:alert(1)");
  renderRoute(<AboutView prefs={makePrefs()} initialTab="credits" />);
  expect(await screen.findByText(credit)).toBeVisible();
  expect(screen.getByRole("link", { name: licence })).toHaveAttribute("href", licenceUrl);
  expect(screen.queryByRole("link", { name: "MIT recording (MP3)" })).toBeNull();
});
