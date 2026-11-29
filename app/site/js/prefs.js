// Remembered choices and device facts. Storage can be missing or throw (private mode, TV WebViews): never fatal.

const KEY = "patefona:";
export const SKINS = ["tr1948", "ap1926", "plain"];
export const VARIANTS = ["atelier", "console", "editorial"];
export const THEMES = ["system", "light", "dark"];
export const CHANNELS = ["tv", "tv1948", "radio", "kids"];
export const LAMPS = ["clean", "warm", "am"];
export const BG_MODES = ["off", "room", "living", "cafe"];

export function load(name, fallback) {
  try {
    const v = localStorage.getItem(KEY + name);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
export function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch { /* storage unavailable: keep in memory */ }
}
export function remove(name) {
  try { localStorage.removeItem(KEY + name); } catch {}
}

// ePrivacy Art. 5(3): a passive first visit writes ZERO localStorage/sessionStorage keys.
// Only when the listener performs an explicit UI/player action do we mark `patefona:engaged = 1` + current tab session.
export function markEngaged() {
  try { sessionStorage.setItem(KEY + "session", "1"); } catch {}
  try {
    if (localStorage.getItem(KEY + "engaged") !== "1") localStorage.setItem(KEY + "engaged", "1");
  } catch {}
}
export function isReturningEngagedSession() {
  try {
    return localStorage.getItem(KEY + "engaged") === "1" && sessionStorage.getItem(KEY + "session") !== "1";
  } catch { return false; }
}
export function isDoNotTrackSignal() {
  return navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1";
}
export function isAnalyticsOff() {
  if (isDoNotTrackSignal()) return true;
  try {
    if (localStorage.getItem("umami:disabled") === "true" || localStorage.getItem("umami.disabled") === "1") return true;
    return JSON.parse(localStorage.getItem(KEY + "analytics_off") || "false") === true;
  } catch { return false; }
}

const q = new URLSearchParams(location.search);
export const params = q;
export const isPreview = q.has("preview") || ["localhost", "127.0.0.1", ""].includes(location.hostname) || location.port !== "";

const ua = navigator.userAgent || "";
export const isTvUa = /Android TV|Android.*TV|AFT[A-Z0-9]+|Silk\/|BRAVIA|SmartTV|SMART-TV|GoogleTV|SHIELD|MIBOX|Tizen|Web0S|VIDAA|NetCast|HbbTV|CrKey|TV Bro/i.test(ua);
export const isIOS = /iP(hone|ad|od)/.test(navigator.platform) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isSafari = isIOS || /^((?!chrome|chromium|crios|fxios|fxa|edg|opr|opios|vivaldi|brave|duckduckgo|yandex|samsungbrowser|ucbrowser|android).)*safari/i.test(ua);
export const canAirPlay = "WebKitPlaybackTargetAvailabilityEvent" in window;
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Low-power boxes: effects become static, meters tick at ~8 fps, no glow blur.
export function lowPerf() {
  if (q.get("perf") === "low") return true;
  if (q.get("perf") === "high") return false;
  if (isTvUa) return true;
  const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4;
  return cores <= 2 || mem <= 2;
}

export function applyDeviceFlags(root = document.documentElement) {
  root.dataset.perf = lowPerf() ? "low" : "auto";
  if (isTvUa || q.has("tv")) root.dataset.device = "tv";
}
