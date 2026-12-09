import type { Prefs, Theme } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";

export function ThemeSwitch({ prefs }: { prefs: Prefs }) {
  const t = I18N[prefs.lang];
  const themes: Theme[] = ["system", "light", "dark"];
  function move(event: React.KeyboardEvent, index: number) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? 2 : (index + (event.key === "ArrowRight" ? 1 : -1) + themes.length) % themes.length;
    prefs.setTheme(themes[next]);
    (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus();
  }
  return <div className="theme-switch" role="radiogroup" aria-label={t.themeAria}>
    {themes.map((theme, index) => <button type="button" role="radio" key={theme} aria-checked={prefs.theme === theme}
      aria-label={t[`theme_${theme}`]} title={t[`theme_${theme}`]} tabIndex={prefs.theme === theme ? 0 : -1}
      onKeyDown={(event) => move(event, index)} onClick={() => prefs.setTheme(theme)}>
      <svg className="icon theme-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
        {theme === "system" ? <><rect x="3" y="4" width="18" height="13" rx="1" /><path d="M8 21h8M12 17v4" /></>
          : theme === "light" ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></>
            : <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />}
      </svg>
    </button>)}
  </div>;
}
