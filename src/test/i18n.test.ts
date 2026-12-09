import { describe, it, expect } from "vitest";
import { t } from "../lib/i18n";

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
