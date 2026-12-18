import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  BROADCAST_CODE_MAX_SECONDS, BROADCAST_CODE_RECEIVER, broadcastCodeFromMetadata,
  encodeBroadcastCode, openBroadcastCodeAudio, type BroadcastCode, type BroadcastCodeAudio,
} from "../lib/broadcastCode";
import type { Lang } from "../lib/usePreferences";
import "../styles/broadcast-code.css";

const COPY = {
  en: {
    title: "Broadcast code by sound", open: "Open experiment", close: "Close experiment",
    intro: "Send the radio's current programme code to a second phone with a short sound.",
    steps: "Pause the radio and use your speaker. On the second phone, open the receiver, press Start capturing and allow its microphone. Then play the code here.",
    receiver: "Open receiver on the second phone", play: "Play radio code", stop: "Stop",
    idle: "Sound starts only when you press Play radio code.", loading: "Getting the current code…",
    playing: "Sending one sound burst…", done: "Sent. Compare the receiver's text with the code below.",
    stopped: "Stopped.", error: "Could not send a current radio code. Check the connection and try again.",
    caption: "Radio metadata captured for this transmission", code: "Transmitted code",
    note: "The receiver displays this text. Results depend on the speakers, microphone and room noise.",
  },
  ru: {
    title: "Код эфира звуком", open: "Открыть опыт", close: "Закрыть опыт",
    intro: "Передайте код текущей радиопередачи на второй телефон коротким звуковым сигналом.",
    steps: "Приостановите радио и используйте динамик. На втором телефоне откройте приёмник, нажмите Start capturing и разрешите микрофон. Затем проиграйте код здесь.",
    receiver: "Открыть приёмник на втором телефоне", play: "Проиграть код радио", stop: "Стоп",
    idle: "Звук включится только по кнопке «Проиграть код радио».", loading: "Получаем текущий код…",
    playing: "Передаём один звуковой сигнал…", done: "Передано. Сравните текст на приёмнике с кодом ниже.",
    stopped: "Остановлено.", error: "Не удалось передать текущий код радио. Проверьте соединение и попробуйте ещё раз.",
    caption: "Данные радио на момент этой передачи", code: "Переданный код",
    note: "Приёмник покажет этот текст. Результат зависит от динамиков, микрофона и шума в комнате.",
  },
} as const;
type Stage = "idle" | "loading" | "playing" | "done" | "stopped" | "error";
type Run = { abort: AbortController; audio?: BroadcastCodeAudio; timer?: number; guard?: number };

export function StudioBroadcastCode({ lang }: { lang: Lang }) {
  const t = COPY[lang === "ru" ? "ru" : "en"];
  const id = useId();
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [snapshot, setSnapshot] = useState<BroadcastCode | null>(null);
  const current = useRef<Run | null>(null);
  const studioPath = useRef(window.location.pathname);
  const release = useCallback(() => {
    const run = current.current;
    current.current = null;
    if (!run) return;
    run.abort.abort();
    window.clearTimeout(run.timer);
    window.clearInterval(run.guard);
    run.audio?.stop();
  }, []);
  const stop = useCallback(() => { release(); setStage("stopped"); }, [release]);
  useEffect(() => {
    const hidden = () => { if (document.hidden && current.current) stop(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); release(); };
  }, [release, stop]);

  async function send() {
    if (current.current || document.hidden || window.location.pathname !== studioPath.current) return;
    const run: Run = { abort: new AbortController() };
    current.current = run;
    setSnapshot(null); setStage("loading");
    const active = () => {
      if (current.current !== run) return false;
      if (document.hidden || window.location.pathname !== studioPath.current) { stop(); return false; }
      return true;
    };
    // Suspense can retain this view after navigation. Guard pending starts as well as playback.
    run.guard = window.setInterval(active, 40);
    run.timer = window.setTimeout(() => { if (active()) { release(); setStage("error"); } }, 8_000);
    try {
      const audio = openBroadcastCodeAudio();
      run.audio = audio;
      const [, response] = await Promise.all([
        audio.ready,
        fetch("/nowplaying.json", { cache: "no-store", credentials: "omit", redirect: "error", signal: run.abort.signal }),
      ]);
      if (!active()) return;
      if (!response.ok) throw new Error("Radio metadata unavailable");
      const data: unknown = await response.json();
      if (!active()) return;
      const code = broadcastCodeFromMetadata(data);
      const samples = await encodeBroadcastCode(code.payload, audio.sampleRate);
      if (!active()) return;
      if (Date.now() / 1000 >= code.endsAt) throw new Error("Radio item ended during preparation");
      window.clearTimeout(run.timer);
      run.timer = window.setTimeout(() => { if (active()) { release(); setStage("error"); } }, (BROADCAST_CODE_MAX_SECONDS + 1) * 1_000);
      setSnapshot(code); setStage("playing");
      await audio.play(samples);
      if (active()) { release(); setStage("done"); }
    } catch {
      if (active()) { release(); setStage("error"); }
    }
  }

  const busy = stage === "loading" || stage === "playing";
  return <section className="prose__sec broadcast-code" aria-labelledby={id + "-title"}>
    <h2 className="broadcast-code__heading">
      <button type="button" className="broadcast-code__drawer" aria-expanded={open} aria-controls={id + "-body"}
        onClick={() => { release(); setSnapshot(null); setStage("idle"); setOpen(!open); }}>
        <span id={id + "-title"}>{t.title}</span><span>{open ? t.close : t.open} {open ? "−" : "+"}</span>
      </button>
    </h2>
    {open && <div id={id + "-body"} className="broadcast-code__body">
      <p className="prose__p">{t.intro}</p>
      <p className="stream-card__note">{t.steps}</p>
      <p><a href={BROADCAST_CODE_RECEIVER} target="_blank" rel="noopener noreferrer">{t.receiver}</a></p>
      <div className="stream-card__btns">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => { void send(); }}>{t.play}</button>
        {busy && <button type="button" className="btn btn--ghost" onClick={stop}>{t.stop}</button>}
      </div>
      <p role="status" aria-live="polite" data-stage={stage}>{t[stage]}</p>
      {snapshot && <div className="broadcast-code__snapshot">
        <p className="eyebrow">{t.caption}</p><p>{snapshot.title}</p>
        <code aria-label={t.code}>{snapshot.payload}</code>
      </div>}
      <p className="stream-card__note">{t.note} <a href="https://github.com/ggerganov/ggwave" target="_blank" rel="noopener noreferrer">ggwave</a></p>
    </div>}
  </section>;
}
