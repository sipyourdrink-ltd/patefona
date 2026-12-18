import { SKINS, type Prefs, type Variant } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full.ts";

const VARIANTS: Variant[] = ["atelier", "console", "editorial"];

export function VariantSwitch({ prefs }: { prefs: Prefs }) {
  const t = I18N[prefs.lang];
  function move<T>(event: React.KeyboardEvent, values: readonly T[], index: number, change: (value: T) => void) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const next = event.key === "Home" ? 0 : event.key === "End" ? values.length - 1 : (index + (forward ? 1 : -1) + values.length) % values.length;
    change(values[next]);
    (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus();
  }
  return <>
    <div className="variants" role="radiogroup" aria-label={t.variantAria}>
      {VARIANTS.map((variant, index) => <button key={variant} type="button" role="radio"
        aria-checked={prefs.variant === variant} tabIndex={prefs.variant === variant ? 0 : -1}
        title={t[`variantNote_${variant}`]} onClick={() => prefs.setVariant(variant)}
        onKeyDown={(event) => move(event, VARIANTS, index, prefs.setVariant)}>{t[`variant_${variant}`]}</button>)}
    </div>
    <div className="skins" role="radiogroup" aria-label={t.skinsAria}>
      {SKINS.map((skin, index) => <button key={skin} type="button" role="radio"
        aria-checked={prefs.skin === skin} tabIndex={prefs.skin === skin ? 0 : -1}
        title={t[`skinNote_${skin}`]} aria-label={t[`skin_${skin}`]} onClick={() => prefs.setSkin(skin)}
        onKeyDown={(event) => move(event, SKINS, index, prefs.setSkin)}>{t[`skinShort_${skin}`]}<small>{t[`skinSub_${skin}`]}</small></button>)}
    </div>
  </>;
}
