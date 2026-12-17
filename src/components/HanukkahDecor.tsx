import { useState } from "react";
import { cn } from "../lib/cn";
import type { Lang } from "../lib/usePreferences";

export const DECORATION_PREF = "pf:hn:hidden";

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
    spin: "Spin the dreidel",
    messages: ["No fault found.", "Carry on broadcasting.", "Accounting objects.", "Miracle approved."],
  },
  ru: {
    spin: "Вращать савивон",
    messages: ["Сбой не найден.", "Продолжайте вещание.", "Бухгалтерия возражает.", "Чудо утверждено."],
  },
};

export function Dreidel({ lang }: { lang: Lang }) {
  const [face, setFace] = useState<number>();
  return <>
    <button type="button" className="hn-spin" aria-label={copy[lang === "ru" ? "ru" : "en"].spin} onClick={(event) => {
      setFace(Math.floor(Math.random() * 4));
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        event.currentTarget.animate?.([
          { transform: "rotateY(0)" }, { transform: "translateY(-8px) rotateY(360deg)" }, { transform: "rotateY(720deg)" },
        ], { duration: 460, easing: "ease-out" });
      }
    }}>{["נ", "ג", "ה", "פ"][face ?? 3]}</button>
    <span aria-live="polite">{face === undefined ? "" : copy[lang === "ru" ? "ru" : "en"].messages[face]}</span>
  </>;
}
