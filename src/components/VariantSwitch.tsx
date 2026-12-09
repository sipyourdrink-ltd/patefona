import React from "react";
import type { Prefs, Variant, Skin } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";

const VARIANTS: { id: Variant; label: string }[] = [
  { id: "atelier", label: "Atelier" },
  { id: "console", label: "Console" },
  { id: "editorial", label: "Folio" },
];

const SKINS: { id: Skin; label: string }[] = [
  { id: "tr1948", label: "1948 radiogram" },
  { id: "ap1926", label: "1926 control room" },
  { id: "plain", label: "Plain" },
];

export function VariantSwitch({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  return (
    <>
      <div className="variants" role="radiogroup" aria-label={s.variant}>
        {VARIANTS.map((v) => (
          <button
            key={v.id}
            type="button"
            role="radio"
            aria-checked={prefs.variant === v.id}
            onClick={() => prefs.setVariant(v.id)}
          >
            {v.label}
          </button>
        ))}
      </div>
      <div className="skins" role="radiogroup" aria-label={s.era}>
        {SKINS.map((sk) => (
          <button
            key={sk.id}
            type="button"
            role="radio"
            aria-checked={prefs.skin === sk.id}
            onClick={() => prefs.setSkin(sk.id)}
          >
            {sk.label}
          </button>
        ))}
      </div>
    </>
  );
}
