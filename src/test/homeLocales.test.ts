import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { I18N } from "../lib/i18n-full";
import { ZH_HOME, HI_HOME } from "../lib/i18n-home";
import { HOME_ALTERNATES, HOME_LOCALES, homeLanguageTarget, isHomePath, nativeHomeLanguage } from "../lib/home-locales";

describe("four-language receiver homes", () => {
  it("uses the pinned reciprocal home contract and preserves legacy query canonicals", () => {
    expect(HOME_ALTERNATES).toEqual({ ru: "https://patefona.com/?lang=ru", en: "https://patefona.com/?lang=en", "zh-Hans": "https://patefona.com/zh-hans/", hi: "https://patefona.com/hi/", "x-default": "https://patefona.com/" });
    for (const [lang, copy] of Object.entries(HOME_LOCALES)) {
      expect(I18N[lang as keyof typeof I18N].docTitle).toBe(copy.title);
      expect(I18N[lang as keyof typeof I18N].docDesc).toBe(copy.description);
    }
    execFileSync(process.execPath, ["scripts/home-seo.mjs", "--check"]);
    execFileSync(process.execPath, ["scripts/home-documents.mjs", "--check"]);
  });

  it("keeps receiver settings and anchors through every explicit language change", () => {
    for (const lang of Object.keys(HOME_LOCALES) as (keyof typeof HOME_LOCALES)[]) {
      const url = new URL(homeLanguageTarget(lang, "?lang=en&channel=kids&theme=dark&skin=ap1926&video=abc&t=18", "#main"), "https://patefona.com");
      expect(url.pathname).toBe(new URL(HOME_ALTERNATES[lang]).pathname);
      expect([...url.searchParams].filter(([key]) => key !== "lang")).toEqual([["channel", "kids"], ["theme", "dark"], ["skin", "ap1926"], ["video", "abc"], ["t", "18"]]);
      expect(url.searchParams.get("lang")).toBe(lang === "ru" || lang === "en" ? lang : null);
      expect(url.hash).toBe("#main");
    }
  });

  it("only recognizes the two native homepage routes", () => {
    expect(nativeHomeLanguage("/zh-hans/")).toBe("zh-Hans");
    expect(nativeHomeLanguage("/hi")).toBe("hi");
    for (const path of ["/HI", "/zh-hans/extra", "/highway", "/api/hi", "/hindi"]) expect(isHomePath(path)).toBe(false);
  });

  it("translates the full receiver controls, disclosure and footer while preserving proper labels", () => {
    expect(Object.keys(ZH_HOME).sort()).toEqual(Object.keys(HI_HOME).sort());
    for (const lang of ["zh-Hans", "hi"] as const) {
      const copy = I18N[lang];
      for (const key of ["tuneIn", "pause", "themeAria", "lamp_clean", "lamp_warm", "bg_room", "bg_living", "bg_cafe", "why", "metadataError", "rearCalBtn", "rearTitle", "reportPublicHint", "footerBefore", "footerNavAria"] as const) {
        expect(copy[key]).toBeTruthy();
        if (key in I18N.en) expect(copy[key]).not.toBe(I18N.en[key as keyof typeof I18N.en]);
      }
      expect(copy.reportPublicHint).toContain("GitHub");
      expect(copy.ageNote).toContain("13+");
      expect(copy.ageNoteKids).toContain("0+");
      expect(copy.kidsProof).toContain("-18 LUFS");
      expect(HOME_LOCALES[lang].boundary).toBeTruthy();
      const document = readFileSync(`${lang === "hi" ? "hi" : "zh-hans"}/index.html`, "utf8");
      expect(document).toContain(`<html lang="${lang}" data-variant="atelier" data-skin="tr1948" data-theme="light">`);
      expect(document).toContain(HOME_LOCALES[lang].noscript);
    }
  });
});
