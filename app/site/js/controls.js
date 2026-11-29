// Knobs, the vernier and the lamp selector. Real ARIA widgets: role=slider with arrows, role=radiogroup with roving focus.
// Pointer: drag up/right to raise, down/left to lower (works for a knob, a dial and a flat slider alike).

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// On TV the D-pad's up/down always moves focus; only left/right change a value.
const tv = () => document.documentElement.dataset.device === "tv";
const vertical = (k) => k === "ArrowUp" || k === "ArrowDown";

/**
 * @param {HTMLElement} el  element with role="slider"
 * @param {{min?:number,max?:number,step?:number,big?:number,value:number,text:(v:number)=>string,
 *          onInput:(v:number)=>void, detents?:number[], render:(v:number)=>void}} o
 */
export function slider(el, o) {
  const min = o.min ?? 0, max = o.max ?? 100, step = o.step ?? 5, big = o.big ?? 20;
  let value = o.value;
  const paint = () => {
    el.setAttribute("aria-valuenow", String(Math.round(value)));
    el.setAttribute("aria-valuetext", o.text(value));
    o.render(value);
  };
  const set = (v, { emit = true, snap = false } = {}) => {
    v = clamp(v, min, max);
    if (snap && o.detents?.length) v = o.detents.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
    if (v === value) { paint(); return; }
    value = v;
    paint();
    if (emit) o.onInput(value);
  };
  el.setAttribute("aria-valuemin", String(min));
  el.setAttribute("aria-valuemax", String(max));
  if (!el.hasAttribute("tabindex")) el.tabIndex = 0;
  paint();

  el.addEventListener("keydown", (e) => {
    if (tv() && vertical(e.key)) return;
    const d = o.detents;
    let next = null;
    if (d?.length) {
      const i = d.findIndex((x) => x >= value - 0.5);
      if (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "PageUp") next = d[Math.min(d.length - 1, (d[i] === value ? i + 1 : i))] ?? max;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "PageDown") next = [...d].reverse().find((x) => x < value) ?? d[0];
    } else {
      if (e.key === "ArrowRight" || e.key === "ArrowUp") next = value + step;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = value - step;
      if (e.key === "PageUp") next = value + big;
      if (e.key === "PageDown") next = value - big;
    }
    if (e.key === "Home") next = min;
    if (e.key === "End") next = max;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // the TV spatial navigator must not also move focus
    set(next);
  });

  const trackEl = el.querySelector?.(".slider__track") || null;
  const valueFromTrackX = (clientX) => {
    if (!trackEl?.getBoundingClientRect) return null;
    const rect = trackEl.getBoundingClientRect();
    if (!(rect.width > 0)) return null;
    return min + ((clientX - rect.left) / rect.width) * (max - min);
  };

  let drag = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const useTrack = Boolean(trackEl && (e.target === trackEl || trackEl.contains?.(e.target) || !e.target?.classList?.contains?.("ctl__label")));
    drag = { x: e.clientX, y: e.clientY, v: value, useTrack };
    try { el.setPointerCapture?.(e.pointerId); } catch {}
    el.classList.add("is-dragging");
    if (useTrack) {
      const next = valueFromTrackX(e.clientX);
      if (next !== null) set(next);
    }
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (drag.useTrack) {
      const next = valueFromTrackX(e.clientX);
      if (next !== null) {
        set(next);
        return;
      }
    }
    const delta = (e.clientX - drag.x) - (e.clientY - drag.y); // right or up raises
    set(drag.v + (delta / 160) * (max - min));
  });
  const end = (e) => {
    if (!drag) return;
    drag = null;
    el.classList.remove("is-dragging");
    try { el.releasePointerCapture?.(e.pointerId); } catch {}
    if (o.detents?.length) set(value, { snap: true });
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  return { set: (v) => set(v, { emit: false }), get: () => value, el };
}

/** A radiogroup of role=radio buttons with roving tabindex. Arrows move and select (APG pattern). */
export function radiogroup(el, { value, onChange }) {
  const radios = () => [...el.querySelectorAll('[role="radio"]')];
  const paint = (v) => {
    el.dataset.value = v;
    for (const r of radios()) {
      const on = r.dataset.v === v;
      r.setAttribute("aria-checked", on ? "true" : "false");
      r.tabIndex = on ? 0 : -1;
    }
  };
  const choose = (v, focus = false) => {
    if (el.dataset.value === v) return;
    paint(v);
    if (focus) el.querySelector(`[data-v="${v}"]`)?.focus();
    onChange(v);
  };
  paint(value);
  el.addEventListener("click", (e) => {
    const r = e.target.closest('[role="radio"]');
    if (r && !r.hasAttribute("aria-disabled")) choose(r.dataset.v);
  });
  el.addEventListener("keydown", (e) => {
    if (tv() && vertical(e.key)) return;
    const list = radios().filter((r) => !r.hasAttribute("aria-disabled"));
    const i = list.findIndex((r) => r.dataset.v === el.dataset.value);
    let j = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") j = i + 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") j = i - 1;
    if (j === null) return;
    // at the edge, let the TV navigator take the focus out of the group
    if (j < 0 || j >= list.length) return;
    e.preventDefault();
    e.stopPropagation();
    choose(list[j].dataset.v, true);
  });
  return { set: paint, get: () => el.dataset.value };
}
