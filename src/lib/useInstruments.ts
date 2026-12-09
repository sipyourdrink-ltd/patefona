import { useEffect } from "react";
import type { RefObject } from "react";

/** Instruments read the playback graph; only that graph owns the media source. */
export function useOscillograph(analyserRef: RefObject<AnalyserNode | null>, canvasRef: RefObject<HTMLCanvasElement | null>, active = true) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g || !active) return;
    let raf = 0, previous = 0;
    let samples = new Uint8Array(0);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    function draw(time = 0) {
      if (!canvas || !g) return;
      if (!document.hidden && time - previous >= (reduced ? 160 : 32)) {
        previous = time;
        const { width, height } = canvas;
        g.fillStyle = "#080C09";
        g.fillRect(0, 0, width, height);
        g.strokeStyle = "#7CF0A6";
        g.lineWidth = 1.5;
        g.beginPath();
        const analyser = analyserRef.current;
        if (analyser) {
          if (samples.length !== analyser.fftSize) samples = new Uint8Array(analyser.fftSize);
          analyser.getByteTimeDomainData(samples);
          const step = width / (samples.length - 1);
          samples.forEach((sample, index) => {
            const y = (sample / 255) * height;
            if (index === 0) g.moveTo(0, y); else g.lineTo(index * step, y);
          });
        } else { g.moveTo(0, height / 2); g.lineTo(width, height / 2); }
        g.stroke();
      }
      raf = requestAnimationFrame(draw);
    }
    draw(160);
    return () => cancelAnimationFrame(raf);
  }, [analyserRef, canvasRef, active]);
}

export function useGalvoNeedle(analyserRef: RefObject<AnalyserNode | null>, needleRef: RefObject<HTMLDivElement | null>, active = true) {
  useEffect(() => {
    const needle = needleRef.current;
    if (!needle || !active) return;
    let raf = 0, level = 0, previous = 0;
    let samples = new Uint8Array(0);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    function tick(time = 0) {
      if (!needle) return;
      if (!document.hidden && time - previous >= (reduced ? 160 : 32)) {
        previous = time;
        const analyser = analyserRef.current;
        let rms = 0;
        if (analyser) {
          if (samples.length !== analyser.fftSize) samples = new Uint8Array(analyser.fftSize);
          analyser.getByteTimeDomainData(samples);
          for (const sample of samples) rms += ((sample - 128) / 128) ** 2;
          rms = Math.sqrt(rms / samples.length);
        }
        level += (Math.min(1, rms * 3.5) - level) * 0.3;
        needle.style.transform = `rotate(${-50 + level * 100}deg)`;
      }
      raf = requestAnimationFrame(tick);
    }
    tick(160);
    return () => cancelAnimationFrame(raf);
  }, [analyserRef, needleRef, active]);
}
