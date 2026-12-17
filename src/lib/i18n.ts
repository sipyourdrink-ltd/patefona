import type { Lang } from "./usePreferences";

// New asynchronous React states, separate from the unchanged legacy copy catalogue.
export const UI_STATES = {
  ru: { loading: "Загрузка…", copyFailed: "Не удалось скопировать." },
  en: { loading: "Loading…", copyFailed: "Could not copy." },
  "zh-Hans": { loading: "正在加载…", copyFailed: "无法复制。" },
  hi: { loading: "लोड हो रहा है…", copyFailed: "कॉपी नहीं हो सका।" },
} as const;

type Strings = {
  nav: { air: string; shelf: string; find: string; about: string };
  tuneIn: string;
  onAirNow: string;
  scheduled: string;
  live: string;
  playing: string;
  tone: string;
  background: string;
  volume: string;
  rearPanel: string;
  credits: string;
  somethingWrong: string;
  nextUp: string;
  whyPlaying: string;
  find: string;
  search: string;
  searchPlaceholder: string;
  language: string;
  theme: string;
  variant: string;
  era: string;
};

const RU: Strings = {
  nav: { air: "В эфир", shelf: "Полка", find: "Поиск", about: "О станции" },
  tuneIn: "Слушать",
  onAirNow: "Сейчас в эфире",
  scheduled: "По расписанию",
  live: "В прямом эфире",
  playing: "Играет",
  tone: "Тон",
  background: "Фон",
  volume: "Громкость",
  rearPanel: "Задняя панель",
  credits: "Титры и лицензии",
  somethingWrong: "Что-то не так в эфире?",
  nextUp: "Далее",
  whyPlaying: "Почему играет этот трек",
  find: "Найти",
  search: "Поиск",
  searchPlaceholder: "Автор, книга или трек…",
  language: "Язык",
  theme: "Тема",
  variant: "Вариант",
  era: "Эпоха",
};

const EN: Strings = {
  nav: { air: "On air", shelf: "Shelf", find: "Find", about: "About" },
  tuneIn: "Tune in",
  onAirNow: "On air now",
  scheduled: "Scheduled",
  live: "Live",
  playing: "Playing",
  tone: "Tone",
  background: "Background mode",
  volume: "Volume",
  rearPanel: "Rear panel",
  credits: "Credits and licences",
  somethingWrong: "Something off on air?",
  nextUp: "Next up",
  whyPlaying: "Why this track is playing",
  find: "Find",
  search: "Search",
  searchPlaceholder: "Author, book or track…",
  language: "Language",
  theme: "Theme",
  variant: "Variant",
  era: "Era",
};

export function t(lang: Lang): Strings {
  return lang === "ru" ? RU : EN;
}
