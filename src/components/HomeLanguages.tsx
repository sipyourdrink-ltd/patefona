import type { Prefs, Lang } from "../lib/usePreferences";
import { HOME_LOCALES } from "../lib/home-locales";

export function HomeLanguages({ prefs }: { prefs: Prefs }) {
  return <select className="lang" aria-label={HOME_LOCALES[prefs.lang].languages}
    value={prefs.lang} onChange={event => prefs.setLang(event.currentTarget.value as Lang)}>
    {(Object.keys(HOME_LOCALES) as Lang[]).map(lang =>
      <option key={lang} value={lang} lang={lang}>{HOME_LOCALES[lang].label}</option>)}
  </select>;
}
