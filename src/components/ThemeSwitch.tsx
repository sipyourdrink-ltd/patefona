import type { Prefs, Theme } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import SydIcon from "./SydIcon";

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
      <SydIcon className="icon" size={16} name={theme === "system" ? "desktop" : theme === "light" ? "sun" : "moon"} />
    </button>)}
  </div>;
}
