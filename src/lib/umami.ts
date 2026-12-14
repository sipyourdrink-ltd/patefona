/**
 * Self-hosted Umami, exactly as the published privacy policy describes it:
 * - the script is fetched only after explicit consent on the Privacy page (ePrivacy Art. 5(3)); there is no prompt;
 * - never on the Kids 0+ channel, never with Global Privacy Control or Do Not Track, never with an opt-out flag;
 * - every send passes `patefonaBeforeSend`, so withdrawing consent, objecting or switching to Kids stops all
 *   requests at once, and query strings and fragments are removed from URLs and referrers before sending.
 */

import { initialPreferences } from "./usePreferences";

const SCRIPT_ID = "umamiScript";
const SCRIPT_SRC = "https://analytics.alexchernysh.com/script.js";
const WEBSITE_ID = "67a15905-3b22-40b5-997a-233c7032f6c8";

type UmamiPayload = Record<string, unknown> & { url?: unknown; referrer?: unknown };
declare global {
  interface Window {
    patefonaBeforeSend?: (type: string, payload: UmamiPayload) => UmamiPayload | false;
  }
}

function readJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}
function readRaw(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function privacySignal(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const win = window as Window & { doNotTrack?: string };
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || win.doNotTrack === "1";
}

/**
 * Conservative: the live page, a Kids link, or the saved choice counts. The saved choice is resolved with the
 * app's own precedence, so a stale legacy `patefona:channel` never outranks a newer `patefona:prefs` choice.
 */
export function kidsActive(): boolean {
  if (document.documentElement.dataset.channel === "kids") return true;
  try { if (new URLSearchParams(location.search).get("channel") === "kids") return true; } catch { /* no location */ }
  try { return initialPreferences().channel === "kids"; } catch { return true; }
}

export function analyticsOptedOut(): boolean {
  return readRaw("umami:disabled") === "true" || readRaw("umami.disabled") === "1" || readJson("patefona:analytics_off") === true;
}

export function consentGranted(): boolean {
  return readJson("patefona:telemetry") === "granted";
}

export function analyticsAllowed(): boolean {
  return consentGranted() && !privacySignal() && !analyticsOptedOut() && !kidsActive();
}

function stripUrl(value: unknown): unknown {
  if (typeof value !== "string" || !value) return value;
  try {
    const url = new URL(value, location.origin);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return value.split(/[?#]/)[0];
  }
}

export function patefonaBeforeSend(_type: string, payload: UmamiPayload): UmamiPayload | false {
  try {
    if (!analyticsAllowed()) return false;
    if (payload && typeof payload === "object") {
      if ("url" in payload) payload.url = stripUrl(payload.url);
      if ("referrer" in payload) payload.referrer = stripUrl(payload.referrer);
    }
    return payload;
  } catch {
    return false;
  }
}

/** Install the send gate, then add the script only when every condition holds. Safe to call repeatedly. */
export function maybeLoadUmami(): boolean {
  if (typeof document === "undefined") return false;
  window.patefonaBeforeSend = patefonaBeforeSend;
  if (document.getElementById(SCRIPT_ID) || !analyticsAllowed()) return false;
  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.defer = true;
  script.src = SCRIPT_SRC;
  Object.assign(script.dataset, {
    websiteId: WEBSITE_ID,
    domains: "patefona.com",
    excludeSearch: "true",
    excludeHash: "true",
    doNotTrack: "true",
    beforeSend: "patefonaBeforeSend",
  });
  document.head.appendChild(script);
  return true;
}
