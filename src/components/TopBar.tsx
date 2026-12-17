import { Link, useLocation } from "react-router-dom";
import type { Prefs } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";
import { ThemeSwitch } from "./ThemeSwitch";
import { VariantSwitch } from "./VariantSwitch";
import { HOME_LOCALES, isHomePath } from "../lib/home-locales";

export function TopBar({ prefs, studioAvailable }: { prefs: Prefs; studioAvailable: boolean }) {
  const t = I18N[prefs.lang];
  const loc = useLocation();
  const kids = prefs.channel === "kids";
  const home = prefs.lang === "ru" || prefs.lang === "en" ? "/air" : HOME_LOCALES[prefs.lang].href;
  const nav = [
    [home, t.tabAir], ["/shelf", t.tabShelf], ["/find", t.tabFind], ["/about", t.tabAbout],
    ...(studioAvailable ? [["/studio", t.navStudio]] : []),
    ...(!kids ? [["/showcase", t.navShowcase]] : []),
  ];
  return <header className="top">
    <Link to={home} className="wordmark" aria-label="Patefona">
      <svg className="wordmark__p" viewBox="80 56 680 888" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d="M140 84L500 84A238 238 0 0 1 500 560L252 560L252 873L140 916L140 560L92 560L92 476L140 476ZM196 112A28 28 0 1 0 196.1 112ZM252 180L252 464L488 464A142 142 0 0 0 488 180Z" /></svg>
      <span className="wordmark__slash" aria-hidden="true"><svg viewBox="820 56 400 888"><polygon fill="currentColor" points="1098,118 1192,118 936,922 842,922" /></svg></span>
      <span className="wordmark__mid" aria-hidden="true"><svg viewBox="710 112 3500 888"><g className="wordmark__ate" fill="none" stroke="currentColor" strokeWidth="92" strokeLinecap="butt" strokeLinejoin="miter" strokeMiterlimit="6"><path d="M770 942L985 232L1200 942M835 730L1135 730" /><path d="M1310 232L1790 232M1550 232L1550 942" /><path d="M2320 232L1940 232L1940 942L2330 942M1940 578L2255 578" /></g><g className="wordmark__fon" fill="none" stroke="currentColor" strokeWidth="92" strokeLinecap="butt" strokeLinejoin="miter" strokeMiterlimit="6"><path d="M2860 232L2490 232L2490 942M2490 578L2795 578" /><polygon points="3020,336 3124,232 3366,232 3470,336 3470,838 3366,942 3124,942 3020,838" /><path d="M3660 942L3660 232L4080 942L4080 232" /></g></svg></span>
      <svg className="wordmark__a" viewBox="60 56 880 888" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d="M500 70.8A148 148 0 1 1 499.9 70.8ZM500 166.8A52 52 0 1 0 500.1 166.8ZM412 320L84 916L217.3 872.9L500 359.2L782.7 872.9L916 916L588 320L500 348.8Z" /><path fill="none" stroke="currentColor" strokeWidth="96" strokeLinecap="butt" strokeLinejoin="miter" strokeMiterlimit="6" d="M242 648Q330 694 408 682L500 770L592 682Q670 694 758 648" /></svg>
    </Link>
    <nav className="nav" aria-label={t.sections}>{nav.map(([to, label]) => <Link key={to} to={to} aria-current={to === home && isHomePath(loc.pathname) || loc.pathname === to || loc.pathname.startsWith(`${to}/`) ? "page" : undefined}>{label}</Link>)}</nav>
    <div className="top__end"><ThemeSwitch prefs={prefs} /><button type="button" className="lang" onClick={() => prefs.setLang(prefs.lang === "ru" ? "en" : "ru")} aria-label={t.langAria}>{t.langBtn}</button></div>
    <div className="top__appearance"><VariantSwitch prefs={prefs} /></div>
  </header>;
}
