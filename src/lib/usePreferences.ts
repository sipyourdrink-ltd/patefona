import { useCallback, useEffect, useState } from "react";

export type Lang = "ru" | "en";
export type Theme = "light" | "dark" | "system";
export type Variant = "atelier" | "console" | "editorial";
export type Skin = "tr1948" | "ap1926" | "plain";
export type Channel = "radio" | "kids" | "tv" | "tv1948";

export interface Prefs {
  lang: Lang;
  theme: Theme;
  variant: Variant;
  skin: Skin;
  channel: Channel;
  setLang: (v: Lang) => void;
  setTheme: (v: Theme) => void;
  setVariant: (v: Variant) => void;
  setSkin: (v: Skin) => void;
  setChannel: (v: Channel) => void;
}

const KEY = "patefona:prefs";

interface Stored {
  lang?: Lang;
  theme?: Theme;
  variant?: Variant;
  skin?: Skin;
  channel?: Channel;
}

function readStored(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : {};
  } catch {
    return {};
  }
}

export function usePreferences(): Prefs {
  const params = new URLSearchParams(window.location.search);
  const initial = readStored();

  const [lang, setLangState] = useState<Lang>((params.get("lang") as Lang) || initial.lang || "ru");
  const [theme, setThemeState] = useState<Theme>(initial.theme || "light");
  const [variant, setVariantState] = useState<Variant>(initial.variant || "atelier");
  const [skin, setSkinState] = useState<Skin>(initial.skin || "tr1948");
  const [channel, setChannelState] = useState<Channel>(
    (params.get("channel") as Channel) || initial.channel || "radio"
  );

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ lang, theme, variant, skin, channel }));
    } catch {
      /* ignore */
    }
  }, [lang, theme, variant, skin, channel]);

  const setLang = useCallback((v: Lang) => setLangState(v), []);
  const setTheme = useCallback((v: Theme) => setThemeState(v), []);
  const setVariant = useCallback((v: Variant) => setVariantState(v), []);
  const setSkin = useCallback((v: Skin) => setSkinState(v), []);
  const setChannel = useCallback((v: Channel) => setChannelState(v), []);

  return { lang, theme, variant, skin, channel, setLang, setTheme, setVariant, setSkin, setChannel };
}
