import React from "react";
import * as Switch from "@radix-ui/react-switch";
import type { Prefs, Theme } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";

export function ThemeSwitch({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const isDark = prefs.theme === "dark";

  return (
    <div className="theme-switch" role="group" aria-label={s.theme}>
      <button
        type="button"
        role="radio"
        aria-checked={prefs.theme === "light"}
        onClick={() => prefs.setTheme("light")}
        title="Light"
      >
        <SunIcon />
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={isDark}
        onClick={() => prefs.setTheme("dark")}
        title="Dark"
      >
        <MoonIcon />
      </button>
    </div>
  );
}

function SunIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}
