// D-pad & remote navigation for Android TV / Fire TV / Smart TV browsers:
//   · Arrows move focus to the nearest visible focusable element in that direction;
//   · Android DPAD_CENTER (keyCode 23) and Enter/Space activate non-button controls ([role="slider"], [data-tv]);
//   · Remote MediaPlayPause / MediaPlay / MediaPause / ChannelUp / ChannelDown dispatch straight to station actions.

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), [role="slider"]:not([tabindex="-1"]), [role="radio"][tabindex="0"], input:not([disabled])';
const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const BACK = new Set(["Escape", "Backspace", "GoBack", "BrowserBack"]);

function visible(el) {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const st = getComputedStyle(el);
  return st.visibility !== "hidden" && !el.closest("[inert], [hidden]");
}

export function initSpatial(scope, { onBack, onMediaKey } = {}) {
  const candidates = () => [...scope.querySelectorAll(FOCUSABLE)].filter(visible);
  const handler = (e) => {
    if (document.documentElement.dataset.device !== "tv") return;

    // Hardware remote media & channel keys
    if (onMediaKey && (
      e.key === "MediaPlayPause" || e.key === "MediaPlay" || e.key === "MediaPause" || e.key === "MediaStop" ||
      e.key === "ChannelUp" || e.key === "ChannelDown" ||
      e.keyCode === 179 || e.keyCode === 126 || e.keyCode === 127
    )) {
      if (onMediaKey(e.key, e.keyCode) !== false) e.preventDefault();
      return;
    }

    // Android TV DPAD_CENTER (keyCode 23) or Enter on custom role controls
    if (e.keyCode === 23 || ((e.key === "Enter" || e.key === " ") && document.activeElement && !document.activeElement.matches("button, a, input"))) {
      const cur = document.activeElement;
      if (cur && visible(cur)) {
        e.preventDefault();
        cur.click?.();
        return;
      }
    }

    if (BACK.has(e.key) || e.keyCode === 4 || e.keyCode === 10009) { // 4: Android back, 10009: Tizen return
      if (e.target.matches?.("input") && e.key === "Backspace") return;
      if (onBack?.() !== false) e.preventDefault();
      return;
    }

    const dir = DIRS[e.key];
    if (!dir) return;
    const list = candidates();
    const cur = document.activeElement && list.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) { e.preventDefault(); list[0]?.focus(); return; }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const dx = bx - ax, dy = by - ay;
      const along = dx * dir[0] + dy * dir[1];
      if (along <= 4) continue;
      const across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
      const score = along + across * 2.2;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { e.preventDefault(); best.focus({ preventScroll: false }); }
  };
  document.addEventListener("keydown", handler);
  return () => document.removeEventListener("keydown", handler);
}
