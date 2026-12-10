import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { StudioView } from "../views/StudioView";
import { I18N } from "../lib/i18n-full.ts";
import { verifyRunReceiptPayload } from "../../app/site/js/studio.js";
import { createReceiptFixture } from "./receiptFixture";
import { jsonResponse, makePrefs, renderRoute } from "./helpers";

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({}, 404)));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Studio React contract", () => {
  it.each(["ru", "en"] as const)("renders 12 dayparts, four contribution doors and unchanged %s copy", async (lang) => {
    const { container } = renderRoute(<StudioView prefs={makePrefs({ lang })} />);
    const copy = I18N[lang];
    expect(screen.getByRole("heading", { name: copy.studioTitle, level: 1 })).toBeVisible();
    expect(container.querySelectorAll(".cw-slice")).toHaveLength(12);
    expect(container.querySelectorAll(".cw-slice.is-live")).toHaveLength(1);
    expect(container.querySelectorAll("[data-cw-btn][aria-current=time]")).toHaveLength(1);
    for (const template of ["scene.yml", "record-78.yml", "clock.yml", "voice-id.yml"]) {
      expect(container.querySelector(`.studio-doors-grid a[href$="template=${template}"]`)).toBeTruthy();
    }
    expect(container.querySelector('a[href$="public-domain-day-2027.md"]')).toBeTruthy();
    for (const link of container.querySelectorAll('a[target="_blank"]')) {
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    fireEvent.click(container.querySelector('[data-cw-btn="0"]')!);
    expect(container.querySelector('[data-cw-btn="0"]')).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector(".studio-wheel__win")).toHaveTextContent("00:00–02:00");
    await waitFor(() => expect(screen.queryByText(copy.studioProbingFeeds)).not.toBeInTheDocument());
  });

  it("releases Friday's selected sector at UTC midnight and follows the next live sector", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-11T22:30:00Z"));
    const { container } = renderRoute(<StudioView prefs={makePrefs()} />);
    const detail = () => container.querySelector("#studioClockDetail .eyebrow");
    fireEvent.click(container.querySelector('[data-cw-btn="11"]')!);
    expect(detail()).toHaveTextContent("22:00–00:00 UTC");

    now.mockReturnValue(Date.parse("2026-12-12T00:00:01Z"));
    fireEvent.focus(window);
    expect(detail()).toHaveTextContent("00:00–02:00 UTC");
    now.mockReturnValue(Date.parse("2026-12-12T13:00:00Z"));
    fireEvent.focus(window);
    expect(detail()).toHaveTextContent("12:00–14:00 UTC");
    expect(container.querySelector(".cw-chip[aria-current=time]")).toHaveTextContent("The Whole Shelf");
    expect(container.querySelectorAll(".cw-slice")).toHaveLength(12);
    await waitFor(() => expect(screen.queryByText(I18N.en.studioProbingFeeds)).not.toBeInTheDocument());
  });

  it("reports unavailable verification without linking to the receipt index", async () => {
    const { container } = renderRoute(<StudioView prefs={makePrefs()} />);
    fireEvent.click(screen.getByRole("button", { name: I18N.en.studioVerifyBtn }));
    await screen.findByText(I18N.en.studioVerifyUnavailable);
    expect(container.querySelector('a[href*="latest.json"]')).toBeNull();
  });

  it("verifies a real Ed25519 fixture from the UI and rejects changed journal data", async () => {
    const { receipt, jwks } = await createReceiptFixture();
    const receiptPath = "/data/schedule/receipts/eu/2026-12-02.receipt.json";
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("bernstein-keys.json")) return jsonResponse(jwks);
      if (url.includes("receipts/latest.json")) return jsonResponse({ latest: { receipt_url: `https://patefona.com${receiptPath}` } });
      if (url === receiptPath) return jsonResponse(receipt);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetch);
    renderRoute(<StudioView prefs={makePrefs()} />);
    fireEvent.click(screen.getByRole("button", { name: I18N.en.studioVerifyBtn }));
    await screen.findByText(I18N.en.studioVerifyPass);
    expect(await verifyRunReceiptPayload(receipt, jwks)).toMatchObject({ ok: true, journalEvents: 2, spineEntries: 1 });
    const tampered = structuredClone(receipt);
    Object.assign(tampered.journal.events[1], { title: "Tampered" });
    expect(await verifyRunReceiptPayload(tampered, jwks)).toMatchObject({ ok: false, reason: expect.stringMatching(/Journal hash mismatch/) });
    const badSignature = structuredClone(receipt);
    const signature = Buffer.from(badSignature.signing.signature_b64, "base64");
    signature[0] ^= 0xff;
    badSignature.signing.signature_b64 = signature.toString("base64");
    expect(await verifyRunReceiptPayload(badSignature, jwks)).toMatchObject({ ok: false, reason: expect.stringMatching(/signature invalid/) });
  });
});

it("uses the production radio UTC grid and applies the Saturday Shelf override to the wheel and radio", async () => {
  const { radioProgrammeBlocks, stationDayparts } = await import("../lib/stationClock");
  const { currentStationSlotIndex } = await import("../../app/site/js/studio.js");
  const radio = (await import("../../app/radio/station.json")).default;
  const kids = (await import("../../app/radio/station-kids.json")).default;
  const rotator = (await import("../../app/rotator/station.json")).default;
  expect([radio.tz, kids.tz, rotator.tz]).toEqual(["UTC", "UTC", "UTC"]);
  const kidsBoundary = Date.parse("2026-12-12T08:00:00Z") / 1000;
  expect(radioProgrammeBlocks(kidsBoundary - 1, 3, true).map((slot) => [slot.program, slot.end])).toEqual([
    ["bedtime", kidsBoundary], ["morning_tales", kidsBoundary + 6 * 3600], ["music_box", kidsBoundary + 12 * 3600],
  ]);
  const saturday = Date.parse("2026-12-12T12:00:00Z") / 1000;
  expect(currentStationSlotIndex(new Date(saturday * 1000))).toBe(6);
  expect(stationDayparts(saturday).slice(6, 9).map(({ program }) => program)).toEqual(["shelf", "shelf", "shelf"]);
  expect(radioProgrammeBlocks(saturday, 2)).toEqual([
    { start: saturday, end: saturday + 6 * 3600, program: "shelf" },
    { start: saturday + 6 * 3600, end: saturday + 8 * 3600, program: "march" },
  ]);
});
