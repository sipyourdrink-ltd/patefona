// Our own frames for the screen. They replace the picture (never sit on top of a playing YouTube player),
// so the era treatment (raster, monochrome, 30 lines) is allowed on them.

import { SYD_ICON_BODIES } from "./syd-icons.js?v=2026-12-03d";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Synced from sipyourdrink-ltd/design (Phosphor Icons v2, MIT).
export const ICONS = {
  air: SYD_ICON_BODIES["broadcast"],
  shelf: SYD_ICON_BODIES["books"],
  find: SYD_ICON_BODIES["magnifying-glass"],
  about: SYD_ICON_BODIES["info"],
  eq: SYD_ICON_BODIES["sliders-horizontal"],
  tv: SYD_ICON_BODIES["television-simple"],
  tv1948: SYD_ICON_BODIES["television"],
  radio: SYD_ICON_BODIES["radio"],
  kids: SYD_ICON_BODIES["sparkle"],
  cast: SYD_ICON_BODIES["screencast"],
  play: SYD_ICON_BODIES["play-fill"],
  pause: SYD_ICON_BODIES["pause-fill"],
  live: SYD_ICON_BODIES["broadcast"],
  book: SYD_ICON_BODIES["book-open"],
  chev: SYD_ICON_BODIES["caret-right"],
  back: SYD_ICON_BODIES["caret-left"],
  down: SYD_ICON_BODIES["caret-down"],
  spark: SYD_ICON_BODIES["sparkle"],
  ext: SYD_ICON_BODIES["arrow-up-right"],
  copy: SYD_ICON_BODIES["copy"],
  dl: SYD_ICON_BODIES["download-simple"],
  exit: SYD_ICON_BODIES["sign-out"],
  vol: SYD_ICON_BODIES["speaker-high"],
  monitor: SYD_ICON_BODIES["desktop"],
  sun: SYD_ICON_BODIES["sun"],
  moon: SYD_ICON_BODIES["moon"],
  link: SYD_ICON_BODIES["link-simple"],
  flag: '<path d="M42.76,50A8,8,0,0,0,40,56V224a8,8,0,0,0,16,0V179.77c26.79-21.16,49.87-9.75,76.45,3.41,16.4,8.11,34.06,16.85,53,16.85,13.93,0,28.54-4.75,43.82-18a8,8,0,0,0,2.76-6V56A8,8,0,0,0,218.76,50c-28,24.23-51.72,12.49-79.21-1.12C111.07,34.76,78.78,18.79,42.76,50ZM216,172.25c-26.79,21.16-49.87,9.74-76.45-3.41-25-12.35-52.81-26.13-83.55-8.4V59.79c26.79-21.16,49.87-9.75,76.45,3.4,25,12.35,52.82,26.13,83.55,8.4Z"/>',
  check: SYD_ICON_BODIES["check"],
  close: SYD_ICON_BODIES["x"],
};
export const icon = (n, cls = "icon") =>
  Object.prototype.hasOwnProperty.call(ICONS, n)
    ? `<svg class="${cls}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false">${ICONS[n]}</svg>`
    : "";

export function confidence(level, label) {
  return `<span class="confidence" data-level="${level}"><span class="confidence__meter" aria-hidden="true"><i></i><i></i><i></i></span>${esc(label)}</span>`;
}

export const ident = (tag, line, sub) => `<div class="ident"><div class="ident__disc" aria-hidden="true"></div><div class="ident__plate">
  <p class="ident__tag">${esc(tag)}</p><p class="ident__line">${esc(line)}</p><p class="ident__sub">${esc(sub)}</p></div></div>`;

// the standby projector: an intertitle on film (film.js draws grain and scratches inside .projector), why it is up,
// when the next number comes and, if the radio is silent, a button to bring the sound in
export const projector = ({ chapter, text, music, label, note, action }) => `<div class="projector"><div class="projector__beam" aria-hidden="true"></div><div class="projector__gate">
  ${chapter ? `<p class="projector__title">${esc(chapter)}</p>` : ""}${text ? `<blockquote class="projector__text">${esc(text)}</blockquote>` : ""}
  ${music ? `<p class="projector__music">${esc(music)}</p>` : ""}</div>
  <div class="projector__foot"><p class="projector__label">${esc(label)}</p>${note ? `<p class="projector__note">${esc(note)}</p>` : ""}${action ? `<button type="button" class="btn btn--ghost projector__radio" data-pj-radio>${esc(action)}</button>` : ""}</div></div>`;

export const bookOnly = ({ label, text, music, book }) => `<div class="bookonly"><div class="bookonly__page">
  <p class="bookonly__label">${esc(label)}</p><blockquote class="bookonly__text">${esc(text)}</blockquote>
  <p class="bookonly__music">${esc(music)}</p><p class="bookonly__book">${esc(book)}</p></div></div>`;

// tube: the 1948 kinescope shows our own station picture behind the caption (instruments.mountScreen);
// plain keeps the flat card with the waveform
export const radioCard = ({ tag, title, sub, tube }) => `<div class="radiocard${tube ? " radiocard--tube" : ""}"><div class="radiocard__text"><p class="radiocard__tag">${esc(tag)}</p>
  <p class="radiocard__title">${esc(title)}</p>${sub ? `<p class="radiocard__sub">${esc(sub)}</p>` : ""}</div>${tube ? "" : `<canvas class="radiocard__wave" aria-hidden="true"></canvas>`}</div>`;

// the Baird televisor: 30 lines of our own station picture (instruments.mountScreen prepends the canvas)
export const baird = (label) => `<div class="baird30"><p class="baird30__label">${esc(label)}</p></div>`;

export const noSignal = (title, sub) => `<div class="nosignal"><p class="nosignal__title">${esc(title)}</p><p class="nosignal__sub">${esc(sub)}</p></div>`;

export const warmup = (text) => `<div class="warmup"><span class="warmup__glow" aria-hidden="true"></span><p class="warmup__text">${esc(text)}</p></div>`;

// typographic series cover, used when a playlist cover image is missing
export const typeCover = (p) => `<span class="cover cover--type" data-kind="${esc(p.kind)}" aria-hidden="true">
  <span class="cover__kind">${esc(p.kind)}</span><span class="cover__name">${esc(p.name)}</span><span class="cover__num">${String(p.n ?? "").padStart(2, "0")}</span></span>`;

export const bernsteinBadge = () => `<svg xmlns="http://www.w3.org/2000/svg" width="138" height="20" viewBox="0 0 138 20" aria-hidden="true" focusable="false">
  <rect width="138" height="20" rx="3" fill="var(--surface)"/>
  <path d="M3 0H20V20H3A3 3 0 0 1 0 17V3A3 3 0 0 1 3 0Z" fill="#A05A41"/>
  <svg x="2" y="2" width="16" height="16" viewBox="0 0 48 48">
    <g fill="none" stroke="#FFFFFF" stroke-width="6" stroke-linecap="butt" stroke-linejoin="miter" stroke-miterlimit="10">
      <path d="M6 11 H14 L30 24 H42"/>
      <path d="M6 24 H14 L30 24 H42"/>
      <path d="M6 37 H14 L30 24 H42"/>
    </g>
  </svg>
  <rect x="0.5" y="0.5" width="137" height="19" rx="2.5" fill="none" stroke="var(--line-2)"/>
  <text x="27" y="14" font-family="-apple-system,'Segoe UI',Helvetica,Arial,sans-serif" font-size="11.5"><tspan fill="var(--ink-2)">runs on </tspan><tspan font-weight="600" fill="var(--ink)">Bernstein</tspan></text>
</svg>`;
