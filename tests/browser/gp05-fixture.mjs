// GP-05 browser fixture: real Chromium, HTMLMediaElement, Web Audio and HLS.
// All remote requests are denied except the TV URL, which is served synthetic local HLS.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export async function fixture(name) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const out = path.resolve(process.env.GP05_OUT || `/evidence/${name}`);
  const mediaRoot = process.env.GP05_MEDIA_DIR || "/evidence/media";
  const runtimeRoot = process.env.GP05_RUNTIME_ASSETS || "/evidence/runtime";
  fs.mkdirSync(out, { recursive: true });
  const require = createRequire(process.env.GP05_PLAYWRIGHT_PACKAGE || "/app/package.json");
  const { chromium } = require("playwright");
  const start = Date.parse("2026-12-09T00:00:00Z") / 1000;
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "examples/catalog.json")));
  const items = Array.from({ length: 24 }, (_, i) => ({
    i, t: start + i * 3600, d: 3600, p: i < 13 ? "jazz" : "nep",
    k: "music", ref: "pd01", s: 1, h: "fixture-" + i,
  }));
  const day = { date: "2026-12-09", start, end: start + 86400, items, head: "fixture-no-air-claim" };
  const control = { radioProgram: "watched", radioStatus: 200 };
  const mime = { ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
    ".html": "text/html", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
    ".mp3": "audio/mpeg", ".ts": "video/mp2t", ".m3u8": "application/vnd.apple.mpegurl" };
  const requests = [], served = {};
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://localhost"), pathname = decodeURIComponent(u.pathname);
    requests.push(pathname);
    const json = (obj, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(status === 204 ? "" : JSON.stringify(obj));
    };
    if (pathname === "/data/catalog.json") return json(catalog);
    if (pathname === "/data/lexicon.json") return json({ aliases: {}, themes: [] });
    if (pathname === "/data/schedule/index.json") return json({ days: [{
      date: day.date, start: day.start, end: day.end, head: day.head,
    }] });
    if (pathname === "/data/schedule/2026-12-09.json") return json(day);
    if (pathname === "/data/radio.json") return json({
      stream: "/radio.mp3", stream_warm: "/radio-warm.mp3", status: "/status-json.xsl",
    });
    if (pathname === "/nowplaying.json") return json({
      title: "Radio fixture 440 Hz", p: control.radioProgram, scope: "world", ref: "pd01", h: "fixture-radio",
    }, control.radioStatus);
    if (pathname === "/nowplaying-kids.json") return json({
      title: "Kids fixture", p: "music_box", ref: "pd02", scope: "kids",
    });
    if (pathname === "/status-json.xsl") return json({ icestats: { source: [] } });
    if (pathname === "/tv/now.json") return json({ id: "fixture-tv", title: "TV 1948 fixture 880 Hz", duration: 150 });
    if (pathname.includes("/receipts/")) return json({}, 204);
    let file, source;
    if (/^\/radio(?:-warm|-kids|-kids-warm)?\.mp3$/.test(pathname)) {
      file = path.join(mediaRoot, "radio.mp3"); source = "synthetic-media";
    } else if (pathname.startsWith("/tv/")) {
      file = path.join(mediaRoot, pathname.endsWith("live.m3u8") ? "tv.m3u8" : path.basename(pathname));
      source = "synthetic-media";
    } else {
      const rel = pathname === "/" ? "index.html" : pathname.slice(1);
      file = path.resolve(root, "app/site", rel); source = "candidate";
      if (!file.startsWith(path.resolve(root, "app/site") + path.sep)) { res.writeHead(403); return res.end(); }
      if (!fs.existsSync(file) && /^(fonts\/|img\/|js\/vendor\/|style-hls-motion-[a-f0-9]+\.css$|player-access-[a-f0-9]+\.css$)/.test(rel)) {
        file = path.join(runtimeRoot, rel); source = "existing-runtime-asset";
      }
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    if (!served[pathname]) served[pathname] = { source, sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
    const size = fs.statSync(file).size;
    const headers = { "Content-Type": mime[path.extname(file)] || "application/octet-stream",
      "Accept-Ranges": "bytes", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
    const m = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
    if (m) {
      const lo = Number(m[1]), hi = m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${lo}-${hi}/${size}`, "Content-Length": hi - lo + 1 });
      return fs.createReadStream(file, { start: lo, end: hi }).pipe(res);
    }
    res.writeHead(200, { ...headers, "Content-Length": size }); fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let display;
  if (!process.env.DISPLAY) {
    display = spawn("Xvfb", [":99", "-screen", "0", "1440x1000x24", "-nolisten", "tcp"], { stdio: "ignore" });
    process.env.DISPLAY = ":99";
    process.on("exit", () => display.kill());
    for (let i = 0; i < 60 && !fs.existsSync("/tmp/.X11-unix/X99"); i++) await new Promise(r => setTimeout(r, 50));
  }
  const browser = await chromium.launch({ headless: false, args: [
    "--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required", "--window-size=1440,1000",
  ] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 }, locale: "en-US",
    recordVideo: { dir: out, size: { width: 1440, height: 1000 } },
  });
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1") return route.continue();
    if (url.hostname === "tv.patefona.com") {
      const response = await context.request.get(origin + url.pathname);
      return route.fulfill({ response, headers: { ...response.headers(), "Access-Control-Allow-Origin": "*" } });
    }
    return route.abort();
  });
  await context.addInitScript(() => {
    window.__gp05 = { audio: [], analysers: [], events: [], ids: new WeakMap(), seq: 0 };
    const g = window.__gp05;
    const observe = v => {
      if (g.ids.has(v)) return;
      g.ids.set(v, ++g.seq);
      for (const type of ["loadstart", "emptied", "loadedmetadata", "playing", "pause", "seeking", "ended"])
        v.addEventListener(type, () => g.events.push({ type, id: g.ids.get(v), time: v.currentTime, at: performance.now() }));
    };
    window.Audio = new Proxy(window.Audio, { construct(target, args) {
      const a = Reflect.construct(target, args); g.audio.push(a); observe(a); return a;
    } });
    const AC = window.AudioContext;
    if (AC) {
      const original = AC.prototype.createAnalyser;
      AC.prototype.createAnalyser = function(...args) {
        const analyser = original.apply(this, args); g.analysers.push(analyser); return analyser;
      };
    }
    new MutationObserver(() => document.querySelectorAll("video").forEach(observe))
      .observe(document, { childList: true, subtree: true });
    document.addEventListener("fullscreenchange", () => g.events.push({
      type: "fullscreenchange", element: document.fullscreenElement?.tagName || null, at: performance.now(),
    }));
  });
  const result = { suite: name, candidate_sha: process.env.GP05_SHA || "working-tree",
    browser: browser.version(), headless: false, media: "synthetic local MP3 440 Hz and HLS 880 Hz color bars",
    production_changed: false, observations: [], checks: [], errors: [] };
  const pages = new Map();
  async function page(name, channel, query = "") {
    const p = await context.newPage(); pages.set(name, p);
    p.on("pageerror", e => result.errors.push({ page: name, error: e.message }));
    await p.goto(`${origin}/?lang=en&t=2026-12-09T12:00:00Z${query}#${channel}`);
    await p.waitForFunction(() => { const el = document.querySelector("#h-onair"); return !!el?.textContent && el.textContent !== "…"; });
    return p;
  }
  async function snapshot(p, label, screenshot = true) {
    await p.evaluate(label => {
      let banner = document.querySelector("#gp05-test-banner");
      if (!banner) {
        banner = document.createElement("div"); banner.id = "gp05-test-banner";
        banner.style.cssText = "position:fixed;bottom:0;left:0;right:0;z-index:99999;padding:8px;background:#111;color:#fff;font:14px monospace;pointer-events:none";
        document.body.append(banner);
      }
      banner.textContent = "GP-05 LOCAL FIXTURE · " + label;
    }, label);
    const state = await p.evaluate(() => {
      const g = window.__gp05;
      return {
        channel: document.querySelector("#set")?.dataset.channel,
        heading: document.querySelector("#h-onair")?.textContent,
        eyebrow: document.querySelector("#onairEyebrow")?.textContent,
        next: document.querySelector("#next")?.textContent, nextHidden: document.querySelector("#next")?.hidden,
        dial: document.querySelector("#dial")?.textContent,
        screenCard: (() => { const el = document.querySelector("#screenCard"); return el && getComputedStyle(el).display !== "none" ? el.textContent : ""; })(),
        railProgram: document.querySelector(".tv-rail__program")?.textContent,
        railNext: document.querySelector("#tvNext")?.textContent,
        device: document.documentElement.dataset.device || null, hash: location.hash,
        volume: Number(document.querySelector("#volume")?.getAttribute("aria-valuenow")),
        fullscreen: document.fullscreenElement?.tagName || null,
        viewport: { width: innerWidth, height: innerHeight },
        media: [...g.audio, ...document.querySelectorAll("video")].filter(v => v.currentSrc || v.src).map(v => {
          const r = v.getBoundingClientRect();
          return { tag: v.tagName, id: g.ids.get(v), src: v.currentSrc || v.src, time: v.currentTime,
            paused: v.paused, muted: v.muted, volume: v.volume, ready: v.readyState, controls: v.controls,
            fit: getComputedStyle(v).objectFit, videoWidth: v.videoWidth, videoHeight: v.videoHeight,
            rect: { x: r.x, y: r.y, width: r.width, height: r.height } };
        }),
        rms: g.analysers.map(a => {
          const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b);
          return Math.sqrt(b.reduce((sum, v) => sum + v*v, 0) / b.length);
        }),
        events: [...g.events],
      };
    });
    result.observations.push({ label, ...state });
    if (screenshot) await p.screenshot({ path: path.join(out, label + ".png") });
    return state;
  }
  async function close() {
    await context.tracing.stop({ path: path.join(out, "trace.zip") });
    const videos = [...pages].map(([name,p]) => [name,p.video()]);
    await context.close();
    for (const [name, video] of videos) if (video) await video.saveAs(path.join(out, name + ".webm"));
    fs.writeFileSync(path.join(out, "receipt.json"), JSON.stringify({ ...result, requests: [...new Set(requests)], served }, null, 2) + "\n");
    await browser.close(); await new Promise(r => server.close(r)); display?.kill();
  }
  return { root, out, origin, context, result, control, page, snapshot, close };
}
