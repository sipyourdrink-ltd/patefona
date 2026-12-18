import { useEffect, useId, useRef, type RefObject } from "react";
import type { Lang } from "../lib/usePreferences";
import { attachLiveVhs } from "../lib/liveVhs";
import "../styles/tv-vhs.css";

const COPY = {
  ru: { label: "VHS-эффект", on: "вкл.", off: "выкл.", unavailable: "VHS недоступен для этого видео. Воспроизведение продолжается." },
  en: { label: "VHS picture", on: "On", off: "Off", unavailable: "VHS is unavailable for this picture. Playback continues." },
  "zh-Hans": { label: "VHS 画面效果", on: "开", off: "关", unavailable: "此视频无法使用 VHS 效果，播放将继续。" },
  hi: { label: "VHS चित्र प्रभाव", on: "चालू", off: "बंद", unavailable: "इस वीडियो पर VHS प्रभाव उपलब्ध नहीं है। वीडियो चलता रहेगा।" },
} satisfies Record<Lang, { label: string; on: string; off: string; unavailable: string }>;

export function LiveVhsCanvas({ videoRef, active, onUnavailable }: {
  videoRef: RefObject<HTMLVideoElement>; active: boolean; onUnavailable: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!active || !video || !canvas) return;
    return attachLiveVhs(video, canvas, onUnavailable);
  }, [videoRef, active, onUnavailable]);
  return <canvas ref={canvasRef} className="tv-vhs-canvas" aria-hidden="true" hidden />;
}

export function LiveVhsControl({ lang, enabled, unavailable, onToggle }: {
  lang: Lang; enabled: boolean; unavailable: boolean; onToggle: () => void;
}) {
  const s = COPY[lang];
  const errorId = useId();
  return <div className="tv-vhs-control">
    <button type="button" className="tv-vhs-toggle" aria-label={s.label} aria-pressed={enabled}
      aria-describedby={unavailable ? errorId : undefined} onClick={onToggle}>
      VHS <span>{enabled ? s.on : s.off}</span>
    </button>
    {unavailable && <p id={errorId} role="status">{s.unavailable}</p>}
  </div>;
}
