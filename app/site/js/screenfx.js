// Analogue screen effects for OUR OWN pictures only: a <canvas> this site draws (the station picture of the radio,
// the ident). Never for the YouTube embed: its terms forbid overlays, filters or other changes to the player, so a
// YouTube scene gets a cabinet around a plain player instead (see style.css § 7).
//
// attachScreenFx(source, { kind, isLive, fps, before }) reads the source's pixels each frame and draws the result to
// its own output canvas:
//   kind "baird":     a 1926 televisor — 30 vertical scan lines, 12.5 frames/s, neon orange, soft along the line.
//   kind "kinescope": a 1948 kinescope — monochrome, scan lines, grain, a hum bar, a slight flicker, the rare roll.
// before(ts) runs right before each sample, so the caller can paint the next source frame in the same loop.
// The loop runs only while the output is on screen, the tab is visible, motion is allowed and isLive() is true;
// otherwise one still frame is drawn. The backing store caps the device pixel ratio at 2.
// Ported from the previous Patefona front end (crt.js); the 1926/1948 looks are ours.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const low = () => document.documentElement.dataset.perf === "low";

export function attachScreenFx(source, { kind = "kinescope", isLive = () => true, fps, before } = {}) {
  if (!(source instanceof HTMLCanvasElement || source instanceof HTMLVideoElement)) {
    throw new TypeError("attachScreenFx: only a <canvas> or <video> this site controls");
  }
  let curKind = kind;
  const out = document.createElement("canvas");
  out.className = `screen-fx screen-fx--${curKind}`;
  out.setAttribute("aria-hidden", "true");
  const stepFor = () => {
    if (fps) return 1000 / fps;
    if (curKind === "baird") return 1000 / (low() ? 8 : 12.5);
    if (curKind === "cinema1926") return 1000 / (low() ? 12 : 17);
    return 1000 / (low() ? 12 : 25);
  };
  // low-resolution sampling buffer: Baird's 30 lines run vertically (3:4 frame) for Radio disc ONLY;
  // kinescope & cinema1926 keep full 4:3 detail (320x240) so real archival video stays sharp and recognizable!
  const buf = document.createElement("canvas");
  const bx = buf.getContext("2d", { willReadFrequently: true });
  const syncBufSize = () => {
    const bw = curKind === "baird" ? 30 : low() ? 160 : 320;
    const bh = curKind === "baird" ? 40 : low() ? 120 : 240;
    if (buf.width !== bw || buf.height !== bh) { buf.width = bw; buf.height = bh; }
  };
  syncBufSize();
  const ox = out.getContext("2d");
  const noise = noiseTiles(4, 128);
  let raf = 0, last = 0, onScreen = false, frameNo = 0, rollAt = performance.now() + 30000 + Math.random() * 60000;

  // neon lamp ramp: black → deep red → orange → pale peach
  const neon = (l) => {
    const r = clamp(l * 2.2, 0, 1), g = clamp((l - 0.25) * 1.4, 0, 1), b = clamp((l - 0.7) * 1.6, 0, 1);
    return [255 * r, 120 * g + 20 * r, 80 * b];
  };

  function fit() {
    const k = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(out.clientWidth * k)), h = Math.max(1, Math.round(out.clientHeight * k));
    if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
  }

  function sample() {
    syncBufSize();
    const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
    if (!sw || !sh) return false;
    const s = Math.max(buf.width / sw, buf.height / sh), dw = sw * s, dh = sh * s; // cover-fit: a framing choice
    bx.fillStyle = "#000"; bx.fillRect(0, 0, buf.width, buf.height);
    try { bx.drawImage(source, (buf.width - dw) / 2, (buf.height - dh) / 2, dw, dh); } catch { return false; }
    const img = bx.getImageData(0, 0, buf.width, buf.height), d = img.data;
    const isBaird = curKind === "baird";
    const isCinema26 = curKind === "cinema1926";
    for (let i = 0; i < d.length; i += 4) {
      const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
      if (isBaird) {
        const [r, g, b] = neon(l ** 1.15);
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      } else if (isCinema26) {
        const v = clamp((l - 0.48) * 1.14 + 0.50, 0, 1);
        d[i] = clamp((v ** 0.90) * 1.06, 0, 1) * 255;
        d[i + 1] = clamp((v ** 1.03) * 0.84, 0, 1) * 255;
        d[i + 2] = clamp((v ** 1.24) * 0.54, 0, 1) * 255;
      } else {
        const v = clamp((l - 0.5) * 1.15 + 0.52, 0, 1) * 255;
        d[i] = v * 0.97; d[i + 1] = v * 0.99; d[i + 2] = v; // cool white phosphor
      }
    }
    bx.putImageData(img, 0, 0);
    return true;
  }

  function draw(ts, moving) {
    fit();
    before?.(ts, moving);
    const W = out.width, H = out.height;
    ox.fillStyle = "#000"; ox.fillRect(0, 0, W, H);
    if (!sample()) return;
    if (curKind === "baird") {
      // each scan line: smooth along its length, a dark gap beside it; the lamp's brightness breathes a little
      const cw = W / buf.width;
      ox.imageSmoothingEnabled = true;
      ox.globalAlpha = moving ? 0.9 + 0.1 * Math.sin(ts / 260) : 0.95;
      for (let x = 0; x < buf.width; x++) ox.drawImage(buf, x, 0, 1, buf.height, x * cw, 0, cw * 0.74, H);
      ox.globalAlpha = 1;
      const g = ox.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.65)");
      ox.fillStyle = g; ox.fillRect(0, 0, W, H);
      return;
    }
    // kinescope: the frame, a rare vertical roll, scan lines, grain, a hum bar, flicker and the tube's vignette
    let dy = 0;
    const since = ts - rollAt;
    if (moving && since > 0 && since < 900) dy = Math.sin((since / 900) * Math.PI * 2.5) * H * 0.06 * (1 - since / 900);
    else if (since >= 900) rollAt = ts + 40000 + Math.random() * 70000;
    ox.imageSmoothingEnabled = true;
    ox.drawImage(buf, 0, dy, W, H);
    ox.fillStyle = "rgba(0,0,0,.28)";
    const pitch = Math.max(2, Math.round(H / 240));
    for (let y = 0; y < H; y += pitch * 1.5) ox.fillRect(0, y, W, Math.max(1, pitch * 0.5));
    ox.globalAlpha = 0.09;
    ox.drawImage(noise[frameNo++ % noise.length], 0, 0, W, H);
    ox.globalAlpha = 1;
    if (moving) {
      const hy = ((ts / 9000) % 1.3 - 0.15) * H;
      const hg = ox.createLinearGradient(0, hy, 0, hy + H * 0.25);
      hg.addColorStop(0, "rgba(255,255,255,0)"); hg.addColorStop(0.4, "rgba(255,255,255,.04)"); hg.addColorStop(0.7, "rgba(0,0,0,.06)"); hg.addColorStop(1, "rgba(0,0,0,0)");
      ox.fillStyle = hg; ox.fillRect(0, hy, W, H * 0.25);
      if (Math.random() < 0.08) { ox.fillStyle = "rgba(0,0,0,.05)"; ox.fillRect(0, 0, W, H); }
    }
    const v = ox.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.55)");
    ox.fillStyle = v; ox.fillRect(0, 0, W, H);
  }

  const running = () => onScreen && !document.hidden && !still() && isLive();
  let wait = 0;
  function frame(ts) {
    raf = 0;
    if (!out.isConnected) { destroy(); return; }
    if (!running()) { draw(ts, false); return; }
    const step = stepFor();
    if (ts - last >= step - 2) { last = ts; draw(ts, true); }
    // weak boxes sleep between frames instead of waking 60 times a second
    if (low()) wait = setTimeout(() => { wait = 0; raf = requestAnimationFrame(frame); }, Math.max(0, step - (performance.now() - last) - 4));
    else raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && !wait) raf = requestAnimationFrame(frame); };
  const io = new IntersectionObserver((e) => { onScreen = e.some((x) => x.isIntersecting); kick(); });
  io.observe(out);
  document.addEventListener("visibilitychange", kick);
  function setKind(nextKind) {
    curKind = nextKind;
    out.className = `screen-fx screen-fx--${curKind}`;
    syncBufSize();
    draw(performance.now(), false);
    kick();
  }
  function destroy() { cancelAnimationFrame(raf); clearTimeout(wait); raf = wait = 0; io.disconnect(); document.removeEventListener("visibilitychange", kick); }

  return { canvas: out, kick, setKind, render: () => draw(performance.now(), false), destroy };
}

function noiseTiles(n, size) {
  return Array.from({ length: n }, () => {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const x = c.getContext("2d"), img = x.createImageData(size, size), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const v = Math.random() * 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    x.putImageData(img, 0, 0);
    return c;
  });
}

// The station picture for «radio on screen»: a 78 rpm shellac record turning under the wordmark. The light on the
// grooves stays put while the label turns, as on a real record. level (0–1) is the radio's real loudness when a meter
// can read it; without one the record still turns at a steady brightness.
export function drawStation(g, w, h, ts, { level = 0.6, title = "", lit = true } = {}) {
  g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
  if (!lit) return;
  const cx = w / 2, cy = h * 0.47, r = Math.min(w * 0.42, h * 0.4), a = (ts / 1000) * (78 / 60) * Math.PI * 2;
  g.save();
  g.globalAlpha = 0.55 + 0.45 * clamp(level, 0, 1);
  g.fillStyle = "#3a3a3a"; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "#1c1c1c"; g.lineWidth = Math.max(1, r / 48);
  for (let k = r - r * 0.05; k > r * 0.4; k -= r / 14) { g.beginPath(); g.arc(cx, cy, k, 0, Math.PI * 2); g.stroke(); }
  // the still reflection: two wedges of light on the grooves
  for (const base of [-0.9, Math.PI - 0.9]) {
    const sh = g.createRadialGradient(cx, cy, r * 0.4, cx, cy, r);
    sh.addColorStop(0, "rgba(255,255,255,0)"); sh.addColorStop(0.6, "rgba(255,255,255,.28)"); sh.addColorStop(1, "rgba(255,255,255,.05)");
    g.fillStyle = sh; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, r, base, base + 0.42); g.closePath(); g.fill();
  }
  // the label turns: a bright disc with a dark printed band and a mark
  g.fillStyle = "#e8e8e8"; g.beginPath(); g.arc(cx, cy, r * 0.36, 0, Math.PI * 2); g.fill();
  g.save(); g.translate(cx, cy); g.rotate(a);
  g.fillStyle = "#555"; g.fillRect(-r * 0.3, -r * 0.05, r * 0.6, r * 0.1);
  g.fillStyle = "#111"; g.fillRect(r * 0.16, -r * 0.24, r * 0.08, r * 0.08);
  g.restore();
  g.fillStyle = "#000"; g.beginPath(); g.arc(cx, cy, Math.max(2, r * 0.035), 0, Math.PI * 2); g.fill();
  // the tone arm resting on the outer grooves
  g.strokeStyle = "#bdbdbd"; g.lineWidth = Math.max(2, r / 22); g.lineCap = "round";
  g.beginPath(); g.moveTo(cx + r * 1.05, cy - r * 0.95); g.lineTo(cx + r * 0.95, cy + r * 0.1); g.lineTo(cx + r * 0.72, cy + r * 0.38); g.stroke();
  g.restore();
  if (title) {
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "alphabetic";
    g.font = `700 ${Math.round(h * 0.075)}px "PT Sans Narrow", sans-serif`;
    g.fillText(title, cx, h * 0.96);
  }
}
