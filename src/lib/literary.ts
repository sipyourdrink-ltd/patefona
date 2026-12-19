import type { Lang } from "./usePreferences";

export const RELATION_KINDS = ["work_named", "work_heard", "cycle_heard", "same_recording", "comparison", "text_setting", "adaptation", "literary_response", "composer", "performer", "editorial_scene", "editorial_theme", "unknown"] as const;
export type RelationKind = typeof RELATION_KINDS[number];
type Bilingual = { ru: string; en: string };
export interface LiteraryReference {
  groupId: string; recordingId: string; revision: string; kind: RelationKind;
  book: Bilingual; author: Bilingual; chapter: Bilingual; basis: Bilingual; editorial: Bilingual; uncertainty: Bilingual;
  confidence: "high" | "medium" | "low"; evidenceStatus: "verified" | "editorial" | "unresolved";
  sources: { url: string; title: string }[];
}
export interface LiterarySummary {
  group_id: string; kind: RelationKind; book_title_ru: string; book_title_en: string;
  author_ru: string; author_en: string; chapter_ru: string; chapter_en: string;
}
export interface LiteraryIndex {
  schema_version: 1; revision: string; credits: Record<string, unknown[]>; records: Record<string, string>; works: Record<string, LiterarySummary>;
}
export interface LiteraryShard { schema_version: 1; revision: string; records: Record<string, unknown> }

export const literaryLanguage = (lang: Lang) => lang === "ru" ? "ru" : "en";
export const literaryText = (value: Bilingual, lang: Lang) => value[literaryLanguage(lang)];
export const relationLabel = (kind: RelationKind, lang: Lang) => ({
  same_recording: ["В тексте указана именно эта запись", "This exact recording is identified in the text"],
  cycle_heard: ["В сцене звучит цикл. Конкретная часть не указана", "The cycle is heard in the scene. The movement is unspecified."],
  work_heard: ["В сцене звучит это произведение", "The music is heard in the scene"],
  comparison: ["В тексте с этой музыкой что-то сравнивают", "The text uses the music as a comparison"],
  work_named: ["Произведение названо в тексте", "The musical work is named in the text"],
  text_setting: ["Текст положен на музыку", "A musical setting of the text"],
  adaptation: ["По литературному произведению", "Based on a literary work"],
  literary_response: ["Литературный отклик на музыку", "A literary response to the music"],
  composer: ["Композитор назван в тексте", "The composer is named in the text"],
  performer: ["Исполнитель назван в тексте", "The performer is named in the text"],
  editorial_scene: ["Редакционная связь со сценой", "An editorial pairing with a scene"],
  editorial_theme: ["Редакционная связь по теме", "An editorial thematic pairing"],
  unknown: ["Связь ещё проверяется", "The connection is still being checked"],
})[kind][lang === "ru" ? 0 : 1];

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, limit: number) => typeof value === "string" && value.length <= limit && !/[\u0000-\u001f]/.test(value) ? value : undefined;
const isKind = (kind: unknown): kind is RelationKind => typeof kind === "string" && RELATION_KINDS.includes(kind as RelationKind);
const revision = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const groupId = (value: unknown) => typeof value === "string" && /^w-[a-f0-9]{16}$/.test(value);

export function literaryShardPath(ref: string) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(ref)) return null;
  let hash = 2166136261;
  for (let i = 0; i < ref.length; i++) hash = Math.imul(hash ^ ref.charCodeAt(i), 16777619) >>> 0;
  return `/data/literary/${(hash & 63).toString(16).padStart(2, "0")}.json`;
}

export function parseLiteraryReference(value: unknown, ref: string): LiteraryReference | undefined {
  if (!object(value) || value.recording_id !== ref || !groupId(value.group_id) || !revision(value.revision) || !isKind(value.kind)) return;
  if (value.kind === "same_recording" && (value.scope !== "recording" || value.confidence !== "high")) return;
  if ((value.kind === "work_heard" || value.kind === "cycle_heard" || value.kind === "comparison") && value.scope !== "composition") return;
  const evidenceStatus = value.kind === "unknown" ? "unresolved" : value.kind.startsWith("editorial_") ? "editorial" : "verified";
  if (value.evidence_status !== evidenceStatus || !["high", "medium", "low"].includes(String(value.confidence))) return;
  const pair = (key: string, limit: number, required = true): Bilingual | undefined => {
    const ru = text(value[`${key}_ru`], limit), en = text(value[`${key}_en`], limit);
    return ru !== undefined && en !== undefined && (!required || (ru.trim() && en.trim())) ? { ru, en } : undefined;
  };
  const book = pair("book_title", 300, value.kind !== "unknown"), author = pair("author", 200, value.kind !== "unknown");
  const chapter = pair("chapter", 300, false), basis = pair("basis", 900, value.kind !== "unknown");
  const editorial = pair("editorial", 400, value.kind !== "unknown"), uncertainty = pair("uncertainty", 600, false);
  if (!book || !author || !chapter || !basis || !editorial || !uncertainty || !Array.isArray(value.sources) || value.sources.length > 12) return;
  if (value.kind === "same_recording") {
    const kinds = new Set(value.sources.map(source => object(source) && source.kind));
    if (!kinds.has("primary") || !kinds.has("catalog")) return;
  }
  const sources: LiteraryReference["sources"] = [];
  for (const source of value.sources) {
    if (!object(source) || !text(source.title, 500) || typeof source.url !== "string") return;
    try {
      const url = new URL(source.url);
      if (url.protocol !== "https:" || url.username || url.password) return;
      const link = { url: url.href, title: source.title as string };
      if (source.kind === "primary") sources.unshift(link);
      else sources.push(link);
    } catch { return; }
  }
  if (!sources.length) return;
  return { groupId: value.group_id as string, recordingId: ref, revision: value.revision as string, kind: value.kind,
    book, author, chapter, basis, editorial, uncertainty, confidence: value.confidence as LiteraryReference["confidence"], evidenceStatus, sources };
}

export function referenceFromShard(value: unknown, ref: string, expectedRevision?: string) {
  if (!object(value) || value.schema_version !== 1 || !revision(value.revision) || !object(value.records) || (expectedRevision && value.revision !== expectedRevision)) return;
  const found = parseLiteraryReference(value.records[ref], ref);
  return found?.revision === value.revision ? found : undefined;
}

export function parseLiteraryIndex(value: unknown): LiteraryIndex | undefined {
  if (!object(value) || value.schema_version !== 1 || !revision(value.revision) || !object(value.records) || !object(value.works) || !object(value.credits)) return;
  for (const [ref, group] of Object.entries(value.records)) {
    if (!Array.isArray(value.credits[ref]) || value.credits[ref].length !== 9) return;
    if (!literaryShardPath(ref) || !groupId(group) || !object(value.works[String(group)])) return;
  }
  for (const [group, row] of Object.entries(value.works)) {
    if (!object(row) || group !== row.group_id || !groupId(group) || !isKind(row.kind)) return;
    for (const key of ["book_title_ru", "book_title_en", "author_ru", "author_en", "chapter_ru", "chapter_en"]) {
      if (text(row[key], 300) === undefined) return;
    }
  }
  return value as unknown as LiteraryIndex;
}
