import { describe, it, expect } from "vitest";
import { t } from "../lib/i18n";
import { I18N, PROGRAMS } from "../lib/i18n-full.ts";
import { I18N as legacyI18N, PROGRAMS as legacyPrograms } from "../../app/site/js/i18n.js";
import { hasCyrillic, localizeAuthor, localizeBook, localizePlaylist } from "../lib/i18nCatalog.ts";
import catalog from "../../public/data/catalog.json";
import credits from "../../public/data/radio-credits.json";

describe("i18n", () => {
  it("returns Russian strings by default", () => {
    const s = t("ru");
    expect(s.tuneIn).toBe("Слушать");
    expect(s.nav.air).toBe("В эфир");
  });

  it("returns English strings", () => {
    const s = t("en");
    expect(s.tuneIn).toBe("Tune in");
    expect(s.nav.air).toBe("On air");
  });
});

describe("complete legacy localization contract", () => {
  it("keeps all existing RU/EN copy and formatter outputs verbatim", () => {
    expect(Object.keys(I18N.ru).sort()).toEqual(Object.keys(I18N.en).sort());
    for (const lang of ["ru", "en"] as const) {
      const current = I18N[lang] as Record<string, unknown>;
      for (const [key, original] of Object.entries(legacyI18N[lang])) {
        expect(current, `${lang}.${key}`).toHaveProperty(key);
        if (typeof original === "function") {
          for (const n of [0, 1, 2, 5, 21, 48]) {
            expect((current[key] as (...args: unknown[]) => unknown)(n, n, 48), `${lang}.${key}(${n})`).toEqual(original(n, n, 48));
          }
        } else {
          expect(current[key], `${lang}.${key}`).toEqual(original);
        }
      }
    }
    expect(PROGRAMS).toEqual(legacyPrograms);
  });

  it("localizes all read-only catalogue playlists, authors and book names", () => {
    expect(catalog.playlists).toHaveLength(31);
    expect(catalog.scenes).toHaveLength(720);
    for (const playlist of catalog.playlists) {
      const en = localizePlaylist(playlist, "en");
      expect(hasCyrillic([en.name, en.about, en.authors].join(" ")), playlist.key).toBe(false);
      expect(localizePlaylist(playlist, "ru").name).toBe(playlist.name);
    }
    for (const scene of catalog.scenes) {
      expect(hasCyrillic(localizeAuthor(scene.author, "en")), `author: ${scene.author}`).toBe(false);
      expect(hasCyrillic(localizeBook(scene.book, scene.en?.book, "en")), `book: ${scene.book}`).toBe(false);
    }
    for (const credit of credits.credits) {
      if (credit.book) expect(hasCyrillic(localizeBook(credit.book, "", "en")), credit.book).toBe(false);
    }
  });
});
