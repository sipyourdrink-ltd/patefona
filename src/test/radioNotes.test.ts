import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { liveRadioNote, sameCredit, type NoteCredit, type RadioNote } from "../lib/radioNotes";
import edition from "../content/radio-notes.json";
import { radioReading } from "../lib/radioReading";

const pages = Array.from("0123456789abcdef", key =>
  JSON.parse(readFileSync(`src/content/radio-notes/notes-${key}.json`, "utf8")) as Record<string, RadioNote>);
const entries = pages.flatMap(page => Object.entries(page));
const credit = (id: string, row: RadioNote): NoteCredit => Object.assign({ id }, Object.fromEntries(
  "file artist page work_year label catalog_no matrix music composer licence licence_url rights_scope".split(" ")
    .map((field, n) => [field, row.credit[n] ?? undefined])));
const norm = (line: string) => line.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

describe("website radio notes", () => {
  it("keeps one identified, sourced, bilingual reading per eligible recording", () => {
    expect(edition.total).toBe(3549);
    expect(entries.length).toBe(edition.total);
    expect(new Set(entries.map(([id]) => id)).size).toBe(edition.total);
    expect(entries.filter(([, row]) => row.reviewed)).toHaveLength(edition.verifiedIndex);
    expect(entries.filter(([, row]) => row.scope === "eu")).toHaveLength(1306);
    for (const lang of ["ru", "en"] as const) {
      expect(new Set(entries.map(([, row]) => norm(row[lang][2]))).size).toBe(edition.total);
    }
    const bad = entries.filter(([id, row]) => {
      const url = new URL(row.url);
      return !/^[gc][a-f\d]{10}$/.test(id) || pages[parseInt(id[1], 16)][id] !== row ||
        !["world", "eu"].includes(row.scope) || !sameCredit(row, credit(id, row)) ||
        !row.credit[0] || !row.credit[2] || !row.credit[9] ||
        url.protocol !== "https:" || url.username || url.password ||
        [row.ru, row.en].some(pair => pair.length !== 3 || !/[.!?…»”]$/.test(pair[2]) || pair.some(value => !value.trim() || value.length > 400));
    });
    expect(bad.map(([id]) => id)).toEqual([]);
  });
  it.each([
    ["c1f8dc6e2a8", "c0a02988498", "Chopin: Op. 74 No"],
    ["c07cd5312b9", "c2131ab42e6", "MuseScore rendering)"],
    ["cb72db8bf57", "c446560b44d", "Concertgebouw, Columbia L1771)"],
  ])("checks both IDs across a shared stem transition starting with %s", async (a, b, title) => {
    const records = [a, b].map(id => credit(id, pages[parseInt(id[1], 16)][id]));
    const resolve = (c: NoteCredit, scheduled?: string) => liveRadioNote(c, "eu", title, "unreviewed", undefined, scheduled);
    const first = await resolve(records[0], a);
    expect(first).toBeDefined();
    expect(await resolve(records[0])).toBeUndefined();
    expect(await resolve(records[0], b)).toBeUndefined();
    expect(await resolve(records[1], a)).toBeUndefined();
    expect(await resolve(records[1])).toBeUndefined();
    const next = await resolve(records[1], b);
    expect(next).toBeDefined();
    expect(next?.ru[2]).not.toBe(first?.ru[2]);
    expect(await resolve({ ...records[0], file: "Another work / " + title }, a)).toBeUndefined();
  });
  it("only recommends a reading for the current identity, stream and explicit status", async () => {
    const id = "cb57482ad7f", c = credit(id, pages[11][id]);
    const title = "Gounod - Morceaux religieux No. 4";
    const row = await liveRadioNote(c, "world", title, "unreviewed", undefined, id);
    expect(row?.ru[0]).toContain("Диккенс");
    expect(row?.en[2]).toContain("pudding");
    expect(await liveRadioNote({ ...c, artist: "Changed" }, "eu", title, "unreviewed", undefined, id)).toBeUndefined();
    expect(await liveRadioNote(c, "world", "Other", "unreviewed", undefined, id)).toBeUndefined();
    for (const status of ["withheld", "matched", "identity_changed", "unknown", undefined]) {
      expect(await liveRadioNote(c, "world", title, status, undefined, id)).toBeUndefined();
    }
    const [key, restricted] = entries.find(([, note]) => note.scope === "eu" && !note.reviewed)!;
    const other = credit(key, restricted), name = other.file!.replace(/\.[^.]+$/, "").replaceAll("_", " ").trim();
    expect(await liveRadioNote(other, "world", name, "unreviewed", undefined, key)).toBeUndefined();
    expect(await liveRadioNote(other, "eu", name, "unreviewed", undefined, key)).toBeDefined();
    expect(radioReading({ title, radioMusic: false, radioNote: row }, "ru")).toBeNull();
    expect(radioReading({ title, radioMusic: true, program: "road", literaryStatus: "unreviewed" }, "en")?.book).toBe("");
    expect(radioReading({ title, radioMusic: true, program: "road", literaryStatus: "identity_changed" }, "en")?.book).toBe("");
  });
});
