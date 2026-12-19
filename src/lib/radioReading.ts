import { noteText } from "./radioNotes";
import { literaryText, relationLabel } from "./literary";
import type { Lang } from "./usePreferences";
import type { NowPlaying } from "./useNowPlaying";

const chapter = "https://ru.wikisource.org/wiki/Одноэтажная_Америка_(Ильф_и_Петров)/Часть_первая#глава9";
const copy = {
  en: {
    unverified: "No confirmed link to this recording.",
    programme: "Programme reading · editorial", book: "Ilf & Petrov · Little Golden America", source: "Chapter 9 (Russian)",
    story: "Ilf and Petrov saved $42 by skipping the radio in their Ford. The foxtrots in the story go unnamed. We picked the music for the drive.",
  },
  ru: {
    unverified: "Связь с этой записью не подтверждена.",
    programme: "Книга программы · выбор редакции", book: "Ильф и Петров · «Одноэтажная Америка»", source: "Глава 9",
    story: "Ильф и Петров сэкономили 42 доллара на радио для форда. Фокстроты в рассказе не названы. Музыку в дорогу выбрали мы.",
  },
  hi: {
    unverified: "इस रिकॉर्डिंग से संबंध की पुष्टि नहीं हुई है।",
    programme: "कार्यक्रम की पुस्तक", book: "Ilf & Petrov · Little Golden America", source: "अध्याय 9 (रूसी)",
    story: "लेखक बिना रेडियो की फ़ोर्ड खरीदते हैं। उन्होंने एक दुर्घटना की कहानी सुनी जिसमें रेडियो फ़ॉक्सट्रॉट बजाता रहा। धुनों के नाम नहीं दिए गए हैं।",
  },
  "zh-Hans": {
    unverified: "尚未确认与此录音的关联。",
    programme: "节目选书", book: "Ilf & Petrov · Little Golden America", source: "第九章（俄语）",
    story: "两位作者听说一场车祸后收音机仍在播放狐步舞曲，于是买了辆不带收音机的福特车。故事没有提到曲名。",
  },
};

// A programme's reading belongs to its slot. Never copy it into the recording's book fields.
export function radioReading(now: NowPlaying, lang: Lang) {
  if (!now.radioMusic) return null;
  const t = copy[lang];
  if (now.literary && now.literary.kind !== "unknown") return {
    label: relationLabel(now.literary.kind, lang), book: [now.author, now.book].filter(Boolean).join(" · "),
    note: now.radioNote ? noteText(now.radioNote, lang).note : literaryText(now.literary.editorial, lang), source: { url: now.literary.sources[0].url, label: now.literary.sources[0].title },
  };
  if (now.radioNote && now.literaryStatus === "unreviewed") return noteText(now.radioNote, lang);
  if (now.program === "road" && now.literaryStatus === "unreviewed" && !now.literary && now.legacyRoadReading) return {
    label: t.programme, book: t.book, note: t.story, source: { url: chapter, label: t.source },
  };
  return { label: "", book: "", note: t.unverified, source: null };
}
