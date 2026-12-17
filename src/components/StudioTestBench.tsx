import { useCallback, useEffect, useId, useRef, useState } from "react";
import { VUMeter } from "./analog/VUMeter";
import { openTestAudio, signalLength, TEST_SIGNALS, vibrationPattern, type TestAudio, type TestKey } from "../lib/studioTestSignal";
import type { Lang } from "../lib/usePreferences";
import "../styles/studio-test-bench.css";

const COPY = {
  en: {
    title: "Studio test bench", open: "Open drawer", close: "Close drawer",
    intro: "Press a key to try a signal on this device. Sound starts muted.",
    generator: "Signal generator", line: "Line tone", cue: "Cue pips", call: "Call sign PF",
    lineSpec: "1 kHz sine", cueSpec: "3 × 880 Hz", callSpec: "650 Hz Morse",
    pattern: "Keying pattern", level: "Local test level", peak: "Peak RMS",
    sound: "Test sound", touch: "Key vibration", on: "On", off: "Off", reset: "Reset",
    idle: "Ready", starting: "Starting", running: "Testing", done: "Complete", stopped: "Stopped",
    unavailable: "Audio unavailable. The keying pattern is shown.",
  },
  ru: {
    title: "Испытательный стенд", open: "Открыть ящик", close: "Закрыть ящик",
    intro: "Нажмите клавишу, чтобы проверить сигнал на этом устройстве. По умолчанию звук выключен.",
    generator: "Генератор сигналов", line: "Проверка линии", cue: "Три сигнала", call: "Позывной PF",
    lineSpec: "Синус 1 кГц", cueSpec: "3 × 880 Гц", callSpec: "Морзе · 650 Гц",
    pattern: "Рисунок сигнала", level: "Уровень тестового сигнала", peak: "Макс. СКЗ",
    sound: "Звук стенда", touch: "Виброотклик", on: "Вкл.", off: "Выкл.", reset: "Сброс",
    idle: "Готов", starting: "Запуск", running: "Проверка", done: "Готово", stopped: "Остановлено",
    unavailable: "Звук недоступен. Показан рисунок сигнала.",
  },
} as const;
const KEYS = [["line", "lineSpec"], ["cue", "cueSpec"], ["call", "callSpec"]] as const;
const VU_OPTIONS = {
  width: 180, height: 144, theme: "light", backgroundColor: "#EFE5CA", boxColor: "#CFC3A8",
  needleColor: "#943927", labelColor: "#42392F", fontFamily: "var(--mono)",
} as const;
type Stage = "idle" | "starting" | "running" | "done" | "stopped";
type Run = { timers: number[]; meterTimer?: number; audio?: TestAudio; allowVibration: boolean; vibrating: boolean };

function vibrate(pattern: number | number[]) {
  try { return typeof navigator.vibrate === "function" && navigator.vibrate(pattern); }
  catch { return false; }
}

export function StudioTestBench({ lang }: { lang: Lang }) {
  const t = COPY[lang === "ru" ? "ru" : "en"];
  const id = useId();
  const [open, setOpen] = useState(false);
  const [sound, setSound] = useState(false);
  const [haptics, setHaptics] = useState(false);
  const [key, setKey] = useState<TestKey>("line");
  const [stage, setStage] = useState<Stage>("idle");
  const [step, setStep] = useState(-1);
  const [peak, setPeak] = useState<number | null>(null);
  const [liveAudio, setLiveAudio] = useState<TestAudio | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [reduced, setReduced] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);
  const current = useRef<Run | null>(null);
  const studioPath = useRef(window.location.pathname);

  const release = useCallback(() => {
    const run = current.current;
    if (!run) return;
    current.current = null;
    for (const timer of run.timers) window.clearTimeout(timer);
    window.clearInterval(run.meterTimer);
    run.audio?.stop();
    if (run.vibrating) vibrate(0);
  }, []);

  const stop = useCallback(() => {
    release();
    setLiveAudio(null);
    setStage("stopped");
  }, [release]);

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const preference = () => setReduced(Boolean(query?.matches));
    const hidden = () => { if (document.hidden && current.current) stop(); };
    query?.addEventListener("change", preference);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      query?.removeEventListener("change", preference);
      document.removeEventListener("visibilitychange", hidden);
      release();
    };
  }, [release, stop]);

  function reset() {
    release();
    setLiveAudio(null); setPeak(null); setStep(-1); setStage("idle");
    setSound(false); setHaptics(false); setUnavailable(false); setKey("line");
  }

  function runTest(next: TestKey) {
    if (window.location.pathname !== studioPath.current) return;
    release();
    const run: Run = { timers: [], allowVibration: haptics, vibrating: false };
    current.current = run;
    // Suspense can retain Studio after pushState or Back. Watch only during a
    // short test, including a pending AudioContext.resume(), never while idle.
    let measuring = false;
    run.meterTimer = window.setInterval(() => {
      if (current.current !== run) return;
      if (window.location.pathname !== studioPath.current) { stop(); return; }
      if (!measuring || !run.audio) return;
      const reading = Math.round(run.audio.rmsDbfs());
      if (reading > -60) setPeak((old) => old === null ? reading : Math.max(old, reading));
    }, 40);
    setKey(next); setStep(-1); setPeak(null); setLiveAudio(null); setUnavailable(false);
    function begin(audio?: TestAudio) {
      if (current.current !== run) return;
      if (window.location.pathname !== studioPath.current) { stop(); return; }
      setStage("running");
      setStep(0);
      if (run.allowVibration) run.vibrating = vibrate(vibrationPattern(next));
      TEST_SIGNALS[next].pulses.forEach((pulse, index) => {
        if (index) run.timers.push(window.setTimeout(() => setStep(index), pulse.at * 1000));
      });
      if (audio) { measuring = true; setLiveAudio(audio); }
      run.timers.push(window.setTimeout(() => {
        release(); setLiveAudio(null); setStage("done");
      }, signalLength(next) * 1000 + 40));
    }
    if (!sound) { begin(); return; }
    setStage("starting");
    function silentFallback() {
      if (current.current !== run) return;
      run.audio?.stop(); run.audio = undefined;
      setUnavailable(true); begin();
    }
    try {
      const audio = openTestAudio(next);
      run.audio = audio;
      // A suspended browser can leave resume() pending. Never play a late signal.
      const timeout = window.setTimeout(silentFallback, 700);
      run.timers.push(timeout);
      void audio.ready.then(() => {
        if (current.current !== run || run.audio !== audio) return;
        window.clearTimeout(timeout); begin(audio);
      }, () => {
        if (current.current !== run || run.audio !== audio) return;
        window.clearTimeout(timeout); silentFallback();
      });
    } catch { silentFallback(); }
  }

  const pulses = TEST_SIGNALS[key].pulses;
  const length = signalLength(key);
  const canVibrate = navigator.maxTouchPoints > 0 && typeof navigator.vibrate === "function";

  return (
    <section className="prose__sec studio-bench" aria-labelledby={id + "-title"}>
      <h2 className="studio-bench__heading">
        <button type="button" className="studio-bench__drawer" aria-expanded={open} aria-controls={id + "-body"}
          onClick={() => { if (open) reset(); setOpen(!open); }}>
          <span className="studio-bench__handle" aria-hidden="true" />
          <span id={id + "-title"}>{t.title}</span>
          <span className="studio-bench__action">{open ? t.close : t.open} <b aria-hidden="true">{open ? "−" : "+"}</b></span>
        </button>
      </h2>
      <div id={id + "-body"} hidden={!open}>
        {open && <div className="studio-bench__chassis">
          <p className="studio-bench__intro">{t.intro}</p>
          <div className="studio-bench__deck">
            <div className="studio-bench__meter" data-static={reduced}>
              {!reduced && <div aria-hidden="true"><VUMeter key={liveAudio ? "signal" : "rest"} mono
                audioContext={liveAudio?.context ?? null} sourceNode={liveAudio?.output ?? null}
                referenceLevel={-24} options={VU_OPTIONS} /></div>}
              <div className="studio-bench__level"><span>{t.peak}</span>
                <output aria-label={t.level} aria-live="off" data-testid="bench-peak">{peak === null ? "—" : peak + " dBFS"}</output>
              </div>
            </div>
            <div className="studio-bench__generator">
              <h3>{t.generator}</h3>
              <div className="studio-bench__keys" role="group" aria-label={t.generator}>
                {KEYS.map(([mode, spec]) => <button key={mode} type="button" className="studio-bench__key"
                  data-active={key === mode && (stage === "running" || stage === "starting")} onClick={() => runTest(mode)}>
                  <span>{t[mode]}</span><small>{t[spec]}</small>
                </button>)}
              </div>
              <div className="studio-bench__strip">
                <div><span>{t.pattern}</span><span>{key === "call" ? "·−−· / ··−·" : t[key]}</span></div>
                <svg viewBox="0 0 200 8" preserveAspectRatio="none" role="img" aria-label={t.pattern + " · " + t[key]}>
                  {pulses.map((pulse, i) => <rect key={i} x={pulse.at / length * 200} width={pulse.length / length * 200}
                    y="1" height="6" data-printed={i <= step && !reduced} />)}
                </svg>
              </div>
            </div>
          </div>
          <div className="studio-bench__footer">
            <p role="status" data-stage={stage}><i aria-hidden="true" />{stage === "idle" ? t.idle : t[key] + " · " + t[stage]}</p>
            <div className="studio-bench__switches">
              <button type="button" aria-pressed={sound} aria-label={t.sound}
                onClick={() => { if (sound && current.current) stop(); setSound(!sound); }}>{t.sound} <b>{sound ? t.on : t.off}</b></button>
              {canVibrate && <button type="button" aria-pressed={haptics} aria-label={t.touch}
                onClick={() => {
                  const run = current.current;
                  if (haptics && run) {
                    run.allowVibration = false;
                    if (run.vibrating) { vibrate(0); run.vibrating = false; }
                  }
                  setHaptics(!haptics);
                }}>
                {t.touch} <b>{haptics ? t.on : t.off}</b></button>}
              <button type="button" onClick={reset}>{t.reset}</button>
            </div>
          </div>
          {unavailable && <p className="studio-bench__notice" role="status">{t.unavailable}</p>}
        </div>}
      </div>
    </section>
  );
}
