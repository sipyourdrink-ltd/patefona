// The standby projector's film: grain, scratches, dust, a flickering lamp and a little gate weave, drawn on a
// transparent canvas inside OUR projector card (shown only when the YouTube player is stopped and hidden).
// Our own code, after the usual old-film recipe (sepia frame + noise + vertical scratches + vignette, as in
// pixijs/filters OldFilmFilter — no code copied). 18 frames/s; one still frame under reduced motion; 8 frames/s and
// no dust on weak TV boxes. The loop stops when the card leaves the screen or the tab is hidden.
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const low = () => document.documentElement.dataset.perf === "low";

export function attachFilm(host) {
  const c = document.createElement("canvas");
  c.className = "film";
  c.setAttribute("aria-hidden", "true");
  host.append(c);
  const g = c.getContext("2d");
  const grain = Array.from({ length: 3 }, () => tile(96));
  const scratches = [];
  let raf = 0, last = 0, onScreen = false, n = 0;

  function fit() {
    // a modest backing store: the film texture is soft by nature
    const k = Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * k)), h = Math.max(1, Math.round(c.clientHeight * k));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return [w, h];
  }

  function draw(moving) {
    const [w, h] = fit();
    g.clearRect(0, 0, w, h);
    // grain
    g.globalAlpha = moving ? 0.16 : 0.1;
    const t = grain[n++ % grain.length], ox = moving ? Math.random() * 96 : 0, oy = moving ? Math.random() * 96 : 0;
    g.fillStyle = g.createPattern(t, "repeat");
    g.save(); g.translate(-ox, -oy); g.fillRect(ox, oy, w, h); g.restore();
    g.globalAlpha = 1;
    // scratches: a few thin vertical lines that live for a while and drift
    if (moving && scratches.length < 3 && Math.random() < 0.18) scratches.push({ x: Math.random() * w, life: 6 + Math.random() * 30, dx: (Math.random() - 0.5) * 1.5, a: 0.18 + Math.random() * 0.3, light: Math.random() < 0.35 });
    for (let i = scratches.length - 1; i >= 0; i--) {
      const s = scratches[i];
      g.fillStyle = s.light ? `rgba(255,250,235,${s.a})` : `rgba(20,14,8,${s.a})`;
      g.fillRect(s.x, 0, Math.max(1, w / 900), h);
      s.x += s.dx; s.life--;
      if (s.life <= 0 || !moving) scratches.splice(i, 1);
    }
    // dust and hairs: one frame each
    if (moving && !low()) {
      for (let i = 0, k = Math.random() < 0.5 ? 1 : 3; i < k; i++) {
        g.fillStyle = Math.random() < 0.7 ? "rgba(15,10,6,.55)" : "rgba(255,250,235,.45)";
        g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 1 + Math.random() * w / 260, 1 + Math.random() * w / 300, Math.random() * 3, 0, Math.PI * 2); g.fill();
      }
      if (Math.random() < 0.04) {
        g.strokeStyle = "rgba(15,10,6,.4)"; g.lineWidth = 1;
        const x = Math.random() * w, y = Math.random() * h;
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 20, y + 10, x + 6, y + 40); g.stroke();
      }
    }
    // the lamp flickers; the gate weaves a fraction of a pixel (our own card, so moving it is ours to do)
    host.style.setProperty("--film-lamp", moving ? (0.9 + Math.random() * 0.1).toFixed(3) : "1");
    host.style.setProperty("--film-weave", moving ? `${((Math.random() - 0.5) * 1.2).toFixed(2)}px` : "0px");
  }

  const running = () => onScreen && !document.hidden && !still();
  const step = () => 1000 / (low() ? 8 : 18);
  let wait = 0;
  function frame(ts) {
    raf = 0;
    if (!c.isConnected) { destroy(); return; }
    if (!running()) { draw(false); return; }
    if (ts - last >= step() - 2) { last = ts; draw(true); }
    // weak boxes sleep between frames instead of waking 60 times a second
    if (low()) wait = setTimeout(() => { wait = 0; raf = requestAnimationFrame(frame); }, Math.max(0, step() - (performance.now() - last) - 4));
    else raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && !wait) raf = requestAnimationFrame(frame); };
  const io = new IntersectionObserver((e) => { onScreen = e.some((x) => x.isIntersecting); kick(); });
  io.observe(c);
  document.addEventListener("visibilitychange", kick);
  function destroy() { cancelAnimationFrame(raf); clearTimeout(wait); raf = wait = 0; io.disconnect(); document.removeEventListener("visibilitychange", kick); }
  return { canvas: c, kick, destroy };
}

function tile(size) {
  const t = document.createElement("canvas"); t.width = t.height = size;
  const x = t.getContext("2d"), img = x.createImageData(size, size), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const v = Math.random() < 0.5 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = Math.random() * 140; }
  x.putImageData(img, 0, 0);
  return t;
}
