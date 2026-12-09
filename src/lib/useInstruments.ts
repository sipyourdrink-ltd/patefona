import { useEffect, useRef } from "react";

export function useOscillograph(audioRef: React.RefObject<HTMLAudioElement | null>, canvasRef: React.RefObject<HTMLCanvasElement | null>) {
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const audio = audioRef.current;
    const canvas = canvasRef.current;
    if (!audio || !canvas) return;

    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const g: CanvasRenderingContext2D = ctx2d;
    const cv: HTMLCanvasElement = canvas;

    function draw() {
      const w = cv.width;
      const h = cv.height;
      g.fillStyle = "#080C09";
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "#7CF0A6";
      g.lineWidth = 1.5;
      g.beginPath();

      if (analyserRef.current) {
        const analyser = analyserRef.current;
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteTimeDomainData(data);
        const step = w / data.length;
        for (let i = 0; i < data.length; i++) {
          const y = (data[i] / 255) * h;
          if (i === 0) g.moveTo(0, y);
          else g.lineTo(i * step, y);
        }
      } else {
        g.moveTo(0, h / 2);
        g.lineTo(w, h / 2);
      }
      g.stroke();
      rafRef.current = requestAnimationFrame(draw);
    }

    function attachAnalyser() {
      if (ctxRef.current || !audio) return;
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ac = new AC();
      const analyser = ac.createAnalyser();
      analyser.fftSize = 512;
      const src = ac.createMediaElementSource(audio);
      src.connect(analyser);
      analyser.connect(ac.destination);
      ctxRef.current = ac;
      analyserRef.current = analyser;
    }

    audio.addEventListener("play", attachAnalyser, { once: true });
    draw();

    return () => {
      cancelAnimationFrame(rafRef.current);
      audio.removeEventListener("play", attachAnalyser);
      ctxRef.current?.close();
    };
  }, [audioRef, canvasRef]);
}

export function useGalvoNeedle(audioRef: React.RefObject<HTMLAudioElement | null>, needleRef: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const needle = needleRef.current;
    if (!needle) return;
    const el: HTMLDivElement = needle;
    let raf = 0;
    let phase = 0;

    function tick() {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        phase += 0.04;
        const angle = -50 + Math.sin(phase) * 30;
        el.style.transform = `rotate(${angle}deg)`;
      }
      raf = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(raf);
  }, [audioRef, needleRef]);
}
