import React from "react";
import { Link, useLocation } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";
import { ThemeSwitch } from "./ThemeSwitch";
import { VariantSwitch } from "./VariantSwitch";

const NAV = [
  { to: "/air", key: "air" as const },
  { to: "/shelf", key: "shelf" as const },
  { to: "/find", key: "find" as const },
  { to: "/about", key: "about" as const },
];

export function TopBar({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const loc = useLocation();

  return (
    <header className="top">
      <Link to="/air" className="wordmark" aria-label="Patefona">
        <span className="wordmark__p">P</span>
        <span className="wordmark__slash" aria-hidden="true">/</span>
        <span className="wordmark__a">А</span>
        <span className="wordmark__mid" aria-hidden="true">фона</span>
      </Link>

      <nav className="nav" aria-label="Primary">
        {NAV.map((n) => (
          <Link
            key={n.to}
            to={n.to}
            aria-current={loc.pathname.startsWith(n.to) ? "page" : undefined}
          >
            {s.nav[n.key]}
          </Link>
        ))}
      </nav>

      <div className="top__end">
        <VariantSwitch prefs={prefs} />
        <ThemeSwitch prefs={prefs} />
        <button
          type="button"
          className="lang"
          onClick={() => prefs.setLang(prefs.lang === "ru" ? "en" : "ru")}
          aria-label={s.language}
        >
          {prefs.lang === "ru" ? "EN" : "RU"}
        </button>
      </div>
    </header>
  );
}
