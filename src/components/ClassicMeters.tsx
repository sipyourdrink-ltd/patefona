import { useEffect, useRef, useState, type RefObject } from "react";
import type { Lang } from "../lib/usePreferences";
import { I18N } from "../lib/i18n-full";

// Five pixels per row. Draw digits locally so the display also works offline.
const digits = [
  [14, 17, 17, 17, 17, 17, 14], [4, 12, 4, 4, 4, 4, 14],
  [14, 17, 1, 2, 4, 8, 31], [30, 1, 1, 14, 1, 1, 30],
  [2, 6, 10, 18, 31, 2, 2], [31, 16, 16, 30, 1, 1, 30],
  [14, 16, 16, 30, 17, 17, 14], [31, 1, 2, 4, 8, 8, 8],
  [14, 17, 17, 14, 17, 17, 14], [14, 17, 17, 15, 1, 1, 14],
].map(rows => rows.map((mask, y) => {
  let row = "";
  for (let x = 0; x < 5; x++) {
    if (mask & (16 >> x)) row += `M${x * 5} ${y * 5}h4v4h-4z`;
  }
  return row;
}).join(""));

function localTime() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(v => String(v).padStart(2, "0")).join(":");
}

function PixelClock({ label, active }: { label: string; active: boolean }) {
  const [time, setTime] = useState(localTime);
  useEffect(() => {
    if (!active) return;
    const tick = () => { if (!document.hidden) setTime(localTime()); };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return <time className="classic-clock" dateTime={time}>
    <span>{label}</span><span className="vh">{time}</span>
    <svg viewBox="0 0 194 34" aria-hidden="true" shapeRendering="crispEdges">
      {time.split("").map((char, index) => <path key={index}
        transform={`translate(${[0, 30, 60, 70, 100, 130, 140, 170][index]} 0)`}
        d={char === ":" ? "M0 10h4v4h-4zM0 25h4v4h-4z" : digits[Number(char)]} />)}
    </svg>
  </time>;
}

// Read the existing output graph. A native player or silent input leaves the LEDs dark.
export function ClassicMeters({ lang, analyserRef, active, playing }: {
  lang: Lang; analyserRef: RefObject<AnalyserNode | null>; active: boolean; playing: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const copy = I18N[lang];
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!active || !ctx) return;
    const columns = 32, rows = 12;
    let bins = new Uint8Array(0);
    let idle = false;
    const draw = () => {
      if (playing && document.hidden) return;
      const analyser = playing && analyserRef.current;
      if (!analyser && idle) return;
      idle = !analyser;
      if (analyser) {
        if (bins.length !== analyser.frequencyBinCount) bins = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(bins);
      }
      // Log-spaced bands give the lower octaves more room.
      let start = 1;
      for (let x = 0; x < columns; x++) {
        const end = Math.max(start + 1, Math.round(bins.length ** ((x + 1) / columns)));
        let peak = 0;
        if (analyser) {
          for (let i = start; i < Math.min(end, bins.length); i++) peak = Math.max(peak, bins[i]);
        }
        start = end;
        for (let y = 0; y < rows; y++) {
          ctx.fillStyle = y >= Math.round(peak * rows / 255) ? "#183025"
            : y > 9 ? "#ff8848" : y > 7 ? "#ffdc56" : "#83f36c";
          ctx.fillRect(x * 6, (rows - 1 - y) * 4, 5, 3);
        }
      }
    };
    draw();
    if (!playing) return;
    const slow = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.perf === "low";
    const timer = window.setInterval(draw, slow ? 250 : 60);
    return () => window.clearInterval(timer);
  }, [analyserRef, active, playing]);
  return <div className="set__meters classic-meters">
    <PixelClock label={copy.deckTime} active={active} />
    <canvas width="192" height="48" ref={ref} aria-label={copy.deckSpectrum} />
  </div>;
}
