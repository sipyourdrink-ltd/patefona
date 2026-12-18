import { useEffect } from "react";
import type { RefObject } from "react";

/** Instruments read the playback graph; only that graph owns the media source. */
export function useOscillograph(analyserRef: RefObject<AnalyserNode | null>, canvasRef: RefObject<HTMLCanvasElement | null>, active = true) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;
    const g = canvas.getContext("2d");
    if (!g) return;
    let raf = 0, previous = 0;
    let samples = new Uint8Array(0);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let width = canvas.clientWidth, height = canvas.clientHeight;
    const measure = () => { width = canvas.clientWidth; height = canvas.clientHeight; };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(canvas);
    if (!observer) window.addEventListener("resize", measure);
    function draw(time = 0) {
      if (!canvas || !g) return;
      if (!document.hidden && width > 0 && height > 0 && time - previous >= (reduced ? 160 : 32)) {
        previous = time;
        // Recheck density while drawing: moving between displays can change it
        // without changing the observed CSS size. Limit backing-store memory.
        const density = window.devicePixelRatio;
        const ratio = Number.isFinite(density) && density > 0 ? Math.min(density, 3) : 1;
        const pixelsWide = Math.max(1, Math.round(width * ratio));
        const pixelsHigh = Math.max(1, Math.round(height * ratio));
        if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
        if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
        // Keep waveform geometry and stroke width in CSS pixels, including
        // fractional-density rounding at either edge of the backing store.
        g.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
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
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", measure);
    };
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
