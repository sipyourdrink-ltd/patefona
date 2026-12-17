import locales from "./home-locales.json";
import sharedSeo from "./home-seo.json";
import type { Lang } from "./usePreferences";

export const HOME_LOCALES = locales;
export const HOME_ORIGIN = sharedSeo.origin;
export const HOME_ALTERNATES: Record<string, string> = Object.fromEntries(
  Object.entries(sharedSeo.localePaths).map(([lang, href]) => [lang, HOME_ORIGIN + href]));

export function nativeHomeLanguage(path: string): Lang | undefined {
  if (/^\/zh-hans\/?$/.test(path)) return "zh-Hans";
  if (/^\/hi\/?$/.test(path)) return "hi";
}

export function isHomePath(path: string): boolean {
  return path === "/" || /^\/air\/?$/.test(path) || nativeHomeLanguage(path) !== undefined;
}

// Language changes preserve channel, appearance, explicit video/time and in-page anchors.
export function homeLanguageTarget(lang: Lang, search: string, hash: string): string {
  const url = new URL(locales[lang].href, HOME_ORIGIN);
  for (const [key, value] of new URLSearchParams(search)) {
    if (key !== "lang") url.searchParams.append(key, value);
  }
  return url.pathname + url.search + hash;
}
