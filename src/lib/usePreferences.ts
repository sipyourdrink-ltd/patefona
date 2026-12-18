import { useCallback, useEffect, useRef, useState } from "react";

export type Lang = "ru" | "en" | "zh-Hans" | "hi";
export type Theme = "light" | "dark" | "system";
export type Variant = "atelier" | "console" | "editorial";
export const SKINS = ["tr1948", "ap1926", "classic", "plain"] as const;
export type Skin = (typeof SKINS)[number];
export type Channel = "radio" | "kids" | "tv" | "tv1948";

interface Values {
  lang: Lang;
  theme: Theme;
  variant: Variant;
  skin: Skin;
  channel: Channel;
}

export interface Prefs extends Values {
  setLang: (v: Lang) => void;
  setTheme: (v: Theme) => void;
  setVariant: (v: Variant) => void;
  setSkin: (v: Skin) => void;
  setChannel: (v: Channel) => void;
}

const KEY = "patefona:prefs";
const allowed = {
  lang: ["ru", "en", "zh-Hans", "hi"],
  theme: ["light", "dark", "system"],
  variant: ["atelier", "console", "editorial"],
  skin: SKINS,
  channel: ["radio", "kids", "tv", "tv1948"],
} as const;
const defaults: Values = { lang: "ru", theme: "light", variant: "atelier", skin: "tr1948", channel: "radio" };

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function initialPreferences(): Values {
  const candidate = read(KEY);
  const stored = candidate && typeof candidate === "object" && !Array.isArray(candidate)
    ? candidate as Record<string, unknown> : {};
  const params = new URLSearchParams(window.location.search);
  // Read published channel links before App normalizes the legacy hash router.
  // Otherwise that passive redirect looks like a new, persistable selection.
  const legacyRoute = window.location.hash.slice(1).split(/[/?]/, 1)[0];
  const legacyChannel = (allowed.channel as readonly string[]).includes(legacyRoute) ? legacyRoute : undefined;
  const values = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof Values)[]) {
    // Query links take precedence; invalid input falls through to a valid saved choice.
    const nativeLang = /^\/zh-hans\/?$/.test(window.location.pathname) ? "zh-Hans" : /^\/hi\/?$/.test(window.location.pathname) ? "hi" : undefined;
    const choices = [key === "lang" ? nativeLang : undefined, params.get(key), key === "channel" ? legacyChannel : undefined, stored[key], read(`patefona:${key}`), defaults[key]];
    const value = choices.find((item) => typeof item === "string" && (allowed[key] as readonly string[]).includes(item));
    (values as unknown as Record<string, unknown>)[key] = value;
  }
  return values;
}

export function usePreferences(linkLang?: string | null, linkSkin?: string | null): Prefs {
  const [values, setValues] = useState(initialPreferences);
  const pendingChoice = useRef(false);
  const current = useRef(values);
  current.current = values;

  // A legacy hash may introduce a query after the first paint. Keep it passive,
  // including after the listener made a previous explicit choice.
  useEffect(() => {
    if (allowed.lang.includes(linkLang as Lang)) {
      setValues(previous => previous.lang === linkLang ? previous : { ...previous, lang: linkLang as Lang });
    }
  }, [linkLang]);

  useEffect(() => {
    const skin = SKINS.find(value => value === linkSkin);
    if (skin) setValues(previous => previous.skin === skin ? previous : { ...previous, skin });
  }, [linkSkin]);

  useEffect(() => {
    // Match the legacy privacy contract: a passive visit does not write storage.
    if (!pendingChoice.current) return;
    pendingChoice.current = false;
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* Private-mode storage is optional. */ }
  }, [values]);

  const update = useCallback(<K extends keyof Values>(key: K, value: Values[K]) => {
    if (!(allowed[key] as readonly string[]).includes(value) || current.current[key] === value) return;
    pendingChoice.current = true;
    setValues((previous) => ({ ...previous, [key]: value }));
  }, []);
  const setLang = useCallback((v: Lang) => update("lang", v), [update]);
  const setTheme = useCallback((v: Theme) => update("theme", v), [update]);
  const setVariant = useCallback((v: Variant) => update("variant", v), [update]);
  const setSkin = useCallback((v: Skin) => update("skin", v), [update]);
  const setChannel = useCallback((v: Channel) => update("channel", v), [update]);

  return { ...values, setLang, setTheme, setVariant, setSkin, setChannel };
}
