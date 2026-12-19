import edition from "../content/radio-notes.json";
import type { Lang } from "./usePreferences";
import type { LiteraryIndex, LiteraryReference } from "./literary";

// These are website reading suggestions. Only playout can establish a literary reference.
export interface NoteCredit {
  id: string; file?: string; artist?: string; page?: string; work_year?: number;
  label?: string; catalog_no?: string; matrix?: string; music?: string; composer?: string;
  licence?: string; licence_url?: string; rights_scope?: string;
}
type Reading = [book: string, locator: string, note: string];
export interface RadioNote {
  credit: unknown[]; scope: "world" | "eu"; reviewed: boolean;
  ru: Reading; en: Reading; url: string;
}
type Page = Record<string, RadioNote>;
const shards = "0123456789abcdef";
async function page(key: string): Promise<Page> {
  return (await import(`../content/radio-notes/notes-${key}.json`)).default;
}

export function sameCredit(row: RadioNote, c: NoteCredit) {
  const fields = [c.file, c.artist, c.page, c.work_year, c.label, c.catalog_no, c.matrix,
    c.music, c.composer, c.licence, c.licence_url, c.rights_scope];
  return row.credit.length === fields.length && fields.every((value, i) => (value ?? null) === row.credit[i]);
}

export async function liveRadioNote(c: NoteCredit, scope: string, title: string, status: unknown, reference?: LiteraryReference, scheduledRef?: unknown) {
  if (!/^[gc][0-9a-f]{10}$/.test(c.id) || (scope !== "world" && scope !== "eu")) return;
  if (status !== "matched" && status !== "unreviewed") return;
  // Playout derives recording_title with Path(title).stem, even for a slash
  // in a descriptive title. The full unsplit credit must still match below.
  if (typeof c.file !== "string") return;
  // A basename can be shared by different works. Require the scheduler's ID too.
  if ((c.file.includes("/") || scheduledRef !== undefined) && scheduledRef !== c.id) return;
  const basename = c.file.slice(c.file.lastIndexOf("/") + 1);
  const dot = basename.lastIndexOf(".");
  const stem = dot > 0 && dot < basename.length - 1 ? basename.slice(0, dot) : basename;
  if (!title || stem.replaceAll("_", " ").trim() !== title) return;
  const row = (await page(c.id[1]))[c.id];
  if (!row || !sameCredit(row, c) || (row.scope !== "world" && row.scope !== scope)) return;
  if (row.reviewed) {
    if (status !== "matched" || reference?.recordingId !== c.id || reference.revision !== edition.revision || reference.kind === "unknown") return;
  } else if (status !== "unreviewed" || reference) return;
  return row;
}

export async function catalogueNotes(credits: NoteCredit[], index: LiteraryIndex) {
  const pages = await Promise.all([...shards].map(page));
  const notes = new Map<string, RadioNote>();
  for (const credit of credits) {
    const row = pages[shards.indexOf(credit.id[1])]?.[credit.id];
    if (!row || !sameCredit(row, credit)) continue;
    if (row.reviewed !== Boolean(index.records[credit.id]) || (row.reviewed && index.revision !== edition.revision)) continue;
    notes.set(credit.id, row);
  }
  return notes;
}

export function noteText(row: RadioNote, lang: Lang) {
  const ru = lang === "ru";
  const [book, locator, note] = ru ? row.ru : row.en;
  return { book, note, label: ru ? "Выбор редакции" : "Editor’s pick", source: { url: row.url, label: locator } };
}
