import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "../lib/cn";
import type { Lang } from "../lib/usePreferences";

const LIGHTING_TIMES = [
  "04T15:54", "05T17:14", "06T16:54", "07T16:54",
  "08T16:54", "09T16:54", "10T16:54", "11T15:55",
].map((time) => Date.parse(`2026-12-${time}:00+02:00`));
const ENDS_AT = Date.parse("2026-12-12T17:16:00+02:00");
export const DECORATION_PREF = "pf:hn:hidden";

export function hanukkahLights(search: string, now: number, afterSeason: 0 | 8) {
  const params = new URLSearchParams(search);
  if (params.get("hn") === "preview") {
    return Math.max(0, Math.min(8, Math.trunc(Number(params.get("hn-lights") || 8)) || 0));
  }
  return now >= ENDS_AT ? afterSeason : LIGHTING_TIMES.filter((start) => start <= now).length;
}

export function decorationsHidden() {
  try { return localStorage.getItem(DECORATION_PREF) === "1"; }
  catch { return false; }
}

export function Tubes({ count, lang }: { count: number; lang: Lang }) {
  return <div className="hn-tubes" role="img" aria-label={lang === "ru" ? `${count} из 8 ламп` : `${count} of 8 lights`}>
    {[8, 7, 6, 5, 0, 4, 3, 2, 1].map((number) => (
      <span key={number} className={cn("hn-tube", number === 0 && "hn-shamash", count > 0 && number <= count && "hn-lit")}>
        <i><b /></i><small>{number === 0 ? "S" : `0${number}`}</small>
      </span>
    ))}
  </div>;
}

const copy = {
  en: {
    show: "Show decorations", hide: "Hide decorations", open: "Open Hanukkah gallery",
    gallery: "Open the Hanukkah gallery", circuit: "MIRACLE CIRCUIT", oil: "OIL RESERVE",
    full: "100% · STILL FULL", stamp: "MIRACLE APPROVED RETROACTIVELY", memo: "INTERNAL MEMORANDUM № 08",
    notice: "The oil was supposed to last one day. Accounting has been notified.", spin: "Spin the dreidel",
    messages: ["No fault found.", "Carry on broadcasting.", "Accounting objects.", "Miracle approved."],
    footer: "Powered by an accounting discrepancy.",
  },
  ru: {
    show: "Показать украшения", hide: "Скрыть украшения", open: "Открыть ханукальную галерею",
    gallery: "Открыть ханукальную галерею", circuit: "ЦЕПЬ ЧУДА", oil: "ЗАПАС МАСЛА",
    full: "100% · ВСЁ ЕЩЁ ПОЛОН", stamp: "ЧУДО УТВЕРЖДЕНО ЗАДНИМ ЧИСЛОМ", memo: "СЛУЖЕБНАЯ ЗАПИСКА № 08",
    notice: "Масла должно было хватить на сутки. Бухгалтерия уведомлена.", spin: "Вращать савивон",
    messages: ["Сбой не найден.", "Продолжайте вещание.", "Бухгалтерия возражает.", "Чудо утверждено."],
    footer: "Работает на бухгалтерском расхождении.",
  },
};

export function Dreidel({ lang }: { lang: Lang }) {
  const [face, setFace] = useState<number>();
  return <>
    <button type="button" className="hn-spin" aria-label={copy[lang].spin} onClick={(event) => {
      setFace(Math.floor(Math.random() * 4));
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        event.currentTarget.animate?.([
          { transform: "rotateY(0)" }, { transform: "translateY(-8px) rotateY(360deg)" }, { transform: "rotateY(720deg)" },
        ], { duration: 460, easing: "ease-out" });
      }
    }}>{["נ", "ג", "ה", "פ"][face ?? 3]}</button>
    <span aria-live="polite">{face === undefined ? "" : copy[lang].messages[face]}</span>
  </>;
}

type Decor = { lights: number; lang: Lang; hidden: boolean; toggle: () => void };
const HolidayContext = createContext<Decor | null>(null);

export function HanukkahProvider({ active, search, lang, children }: {
  active: boolean; search: string; lang: Lang; children: ReactNode;
}) {
  const [now, setNow] = useState(Date.now);
  const [hidden, setHidden] = useState(decorationsHidden);
  useEffect(() => {
    if (!active) return;
    function refresh() { setNow(Date.now()); }
    function syncPreference() { setHidden(decorationsHidden()); }
    refresh();
    syncPreference();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", syncPreference);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", syncPreference);
    };
  }, [active]);
  const lights = hanukkahLights(search, now, 0);
  const visible = active && (lights > 0 || new URLSearchParams(search).get("hn") === "preview");
  function toggle() {
    const next = !hidden;
    setHidden(next);
    try { localStorage.setItem(DECORATION_PREF, next ? "1" : "0"); } catch { /* Session-only preference. */ }
  }
  return <HolidayContext.Provider value={visible ? { lights, lang, hidden, toggle } : null}>{children}</HolidayContext.Provider>;
}

export function HanukkahDecor({ part }: { part: "header" | "bank" | "oil" | "stamp" | "memo" | "footer" }) {
  const decor = useContext(HolidayContext);
  if (!decor || (decor.hidden && part !== "header")) return null;
  const { lights, lang, hidden, toggle } = decor;
  const t = copy[lang];
  const gallery = lang === "ru" ? "/hanukkah?lang=ru" : "/hanukkah";
  switch (part) {
    case "header": return <>
      {!hidden && <Link className="hn-garland hn-decor" to={gallery} aria-label={t.open}>
        <svg viewBox="0 0 800 30" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => (
          <Fragment key={i}><path d={`M${i * 100} 1q50 25 100 0`} /><ellipse cx={i * 100 + 50} cy="18" rx="3" ry="5" /></Fragment>
        ))}</svg>
      </Link>}
      <div className="hn-toggle hn-decor"><button type="button" onClick={toggle}>{hidden ? t.show : t.hide}</button></div>
    </>;
    case "bank": return <Link className="hn-bank hn-decor" to={gallery}>
      <span className="hn-bank-label">{t.circuit} · 0{lights}/08</span><Tubes count={lights} lang={lang} />
      <span className="hn-keepsakes" aria-hidden="true"><i className="hn-doughnut" /><i className="hn-jug" /></span>
    </Link>;
    case "oil": return <div className="hn-oil hn-decor"><span>{t.oil}</span><i aria-hidden="true" /><small>{t.full}</small></div>;
    case "stamp": return <Link className="hn-stamp hn-decor" to={gallery}>{t.stamp}</Link>;
    case "memo": return <div className="hn-memo hn-decor">
      <small>{t.memo}</small><p>{t.notice}</p><Dreidel lang={lang} /><p><Link to={gallery}>{t.gallery}</Link></p>
    </div>;
    case "footer": return <Link className="hn-footer hn-decor" to={gallery}>{t.footer}</Link>;
  }
}
