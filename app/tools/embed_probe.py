"""Probe which catalog videos actually play inside the embedded player.

The Data API flag `embeddable` is not enough: rights holders can block embedded playback
(player error 150/101) per site or per region. This opens the local site in real Chrome and
asks the IFrame API to start each video, recording PLAYING or the error code.

    python3 -m http.server 8765 --directory site &      # serve the site
    /opt/homebrew/opt/python@3.11/bin/python3.11 -I tools/embed_probe.py   # needs playwright + Google Chrome

Writes catalog/embed_probe.json: {vid: {"ok": bool, "code": int|null}, "_meta": {...}}.
build_catalog.py folds it in (`playable`), and the rotator skips unplayable videos.
"""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

APP = Path(__file__).resolve().parents[1]
OUT = APP / "catalog/embed_probe.json"
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/"

JS = """
async (vid) => {
  if (!window.__probe) {
    await new Promise((res) => {
      if (window.YT && window.YT.Player) return res();
      window.onYouTubeIframeAPIReady = res;
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
    });
    const d = document.createElement('div'); d.id = 'probe'; document.body.appendChild(d);
    window.__probe = await new Promise((res) => {
      const p = new YT.Player('probe', { width: 320, height: 180, host: 'https://www.youtube-nocookie.com',
        playerVars: { playsinline: 1, mute: 1 },
        events: { onReady: () => res(p), onStateChange: (e) => window.__probeEv && window.__probeEv({ state: e.data }),
                  onError: (e) => window.__probeEv && window.__probeEv({ error: e.data }) } });
    });
  }
  return await new Promise((res) => {
    const timer = setTimeout(() => res({ timeout: true }), 15000);
    window.__probeEv = (ev) => {
      if (ev.error !== undefined) { clearTimeout(timer); res({ error: ev.error }); }
      else if (ev.state === 1) { clearTimeout(timer); res({ playing: true }); }
    };
    window.__probe.mute();
    window.__probe.loadVideoById({ videoId: vid, startSeconds: 5 });
  });
}
"""


def main():
    catalog = json.loads((APP / "site/data/catalog.json").read_text())
    vids = sorted(catalog["videos"])
    result = {}
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", headless=True, args=["--autoplay-policy=no-user-gesture-required"])
        page = b.new_page()
        page.goto(BASE)
        for i, vid in enumerate(vids, 1):
            r = page.evaluate(JS, vid)
            ok = bool(r.get("playing"))
            result[vid] = {"ok": ok, "code": r.get("error"), "timeout": bool(r.get("timeout"))}
            if not ok:
                print(f"{i:3}/{len(vids)} {vid} -> {r}", flush=True)
        b.close()
    result["_meta"] = {"checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "origin": BASE,
                       "note": "region and embedding-domain dependent; re-run from the deploy origin"}
    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True) + "\n")
    bad = [v for v, x in result.items() if v != "_meta" and not x["ok"]]
    print(f"{len(vids) - len(bad)}/{len(vids)} play embedded; {len(bad)} do not -> {OUT}")


if __name__ == "__main__":
    main()
