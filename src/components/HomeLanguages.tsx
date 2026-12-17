import type { MouseEvent } from "react";
import { useLocation } from "react-router-dom";
import type { Prefs, Lang } from "../lib/usePreferences";
import { HOME_LOCALES, homeLanguageTarget } from "../lib/home-locales";

export function HomeLanguages({ prefs }: { prefs: Prefs }) {
  const location = useLocation();
  const copy = HOME_LOCALES[prefs.lang];
  function select(event: MouseEvent<HTMLAnchorElement>, lang: Lang) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    prefs.setLang(lang);
  }
  return <div className="home-languages">
    <nav aria-label={copy.languages}>
      {(Object.keys(HOME_LOCALES) as Lang[]).map(lang => <a key={lang}
        href={homeLanguageTarget(lang, location.search, location.hash)} lang={lang} hrefLang={lang}
        aria-current={lang === prefs.lang ? "page" : undefined} onClick={event => select(event, lang)}>{HOME_LOCALES[lang].label}</a>)}
    </nav>
    <p>{copy.boundary}</p>
  </div>;
}
