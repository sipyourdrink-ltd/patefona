import { createElement } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { maybeLoadUmami, patefonaBeforeSend } from "../lib/umami";
import { EditorialContent } from "../lib/editorial";
import { I18N } from "../lib/i18n-full";
import editorial from "../content/editorial.json";
import { renderRoute } from "./helpers";

const script = () => document.getElementById("umamiScript") as HTMLScriptElement | null;
const grant = () => localStorage.setItem("patefona:telemetry", JSON.stringify("granted"));

function setSignal(name: "globalPrivacyControl" | "doNotTrack", value: unknown) {
  Object.defineProperty(navigator, name, { value, configurable: true });
}

describe("consent-gated Umami", () => {
  beforeEach(() => {
    localStorage.clear();
    script()?.remove();
    delete document.documentElement.dataset.channel;
    setSignal("globalPrivacyControl", undefined);
    setSignal("doNotTrack", null);
    history.replaceState(null, "", "/");
  });
  afterEach(() => { script()?.remove(); history.replaceState(null, "", "/"); });

  it("adds no script and sends nothing without consent", () => {
    expect(maybeLoadUmami()).toBe(false);
    expect(script()).toBeNull();
    expect(patefonaBeforeSend("event", { url: "https://patefona.com/air" })).toBe(false);
    localStorage.setItem("patefona:telemetry", JSON.stringify("declined"));
    expect(maybeLoadUmami()).toBe(false);
  });

  it("loads the self-hosted script once after consent, scoped to patefona.com", () => {
    grant();
    expect(maybeLoadUmami()).toBe(true);
    expect(maybeLoadUmami()).toBe(false);
    const el = script()!;
    expect(el.src).toBe("https://analytics.alexchernysh.com/script.js");
    expect(el.dataset).toMatchObject({
      websiteId: "67a15905-3b22-40b5-997a-233c7032f6c8", domains: "patefona.com",
      excludeSearch: "true", excludeHash: "true", doNotTrack: "true", beforeSend: "patefonaBeforeSend",
    });
    expect(window.patefonaBeforeSend).toBe(patefonaBeforeSend);
  });

  it.each([
    ["Global Privacy Control", () => setSignal("globalPrivacyControl", true)],
    ["Do Not Track", () => setSignal("doNotTrack", "1")],
    ["the objection flag", () => localStorage.setItem("patefona:analytics_off", "true")],
    ["umami:disabled", () => localStorage.setItem("umami:disabled", "true")],
    ["the live Kids channel", () => { document.documentElement.dataset.channel = "kids"; }],
    ["a saved Kids channel", () => localStorage.setItem("patefona:prefs", JSON.stringify({ channel: "kids" }))],
    ["a legacy saved Kids channel", () => localStorage.setItem("patefona:channel", JSON.stringify("kids"))],
    ["a Kids link", () => history.replaceState(null, "", "/?channel=kids")],
  ])("never loads or sends with consent when %s is set", (_name, apply) => {
    grant();
    apply();
    expect(maybeLoadUmami()).toBe(false);
    expect(script()).toBeNull();
    expect(patefonaBeforeSend("pageview", { url: "https://patefona.com/" })).toBe(false);
  });

  it("a newer radio choice outranks a stale legacy Kids key", () => {
    grant();
    localStorage.setItem("patefona:channel", JSON.stringify("kids"));
    localStorage.setItem("patefona:prefs", JSON.stringify({ channel: "radio" }));
    expect(maybeLoadUmami()).toBe(true);
    expect(patefonaBeforeSend("pageview", { url: "https://patefona.com/" })).not.toBe(false);
  });

  it("strips query strings and fragments from the URL and referrer", () => {
    grant();
    const out = patefonaBeforeSend("pageview", { url: "https://patefona.com/air?channel=radio#x", referrer: "https://news.ycombinator.com/item?id=1#c" });
    expect(out).toMatchObject({ url: "https://patefona.com/air", referrer: "https://news.ycombinator.com/item" });
  });

  it("stops every send at once after withdrawal, objection or a switch to Kids", () => {
    grant();
    maybeLoadUmami();
    const payload = { url: "https://patefona.com/" };
    expect(patefonaBeforeSend("pageview", { ...payload })).not.toBe(false);
    localStorage.setItem("patefona:telemetry", JSON.stringify("declined"));
    expect(patefonaBeforeSend("pageview", { ...payload })).toBe(false);
    grant();
    document.documentElement.dataset.channel = "kids";
    expect(patefonaBeforeSend("pageview", { ...payload })).toBe(false);
    document.documentElement.dataset.channel = "radio";
    localStorage.setItem("umami:disabled", "true");
    expect(patefonaBeforeSend("pageview", { ...payload })).toBe(false);
  });

  it("the Privacy page toggle is the only way in: on loads the script, off blocks every send", () => {
    const t = I18N.en;
    renderRoute(createElement(EditorialContent, { html: editorial.en.privacy, lang: "en" }));
    expect(script()).toBeNull();
    expect(screen.getByText(t.privBaseOn)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t.privBtnEnable }));
    expect(script()).not.toBeNull();
    expect(patefonaBeforeSend("pageview", { url: "https://patefona.com/" })).not.toBe(false);
    fireEvent.click(screen.getByRole("button", { name: t.privBtnDisable }));
    expect(patefonaBeforeSend("pageview", { url: "https://patefona.com/" })).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: t.privBtnEnable }));
    fireEvent.click(screen.getByRole("button", { name: t.privBaseBtnOff }));
    expect(screen.getByText(t.privBaseOff)).toBeTruthy();
    expect(patefonaBeforeSend("pageview", { url: "https://patefona.com/" })).toBe(false);
  });
});
