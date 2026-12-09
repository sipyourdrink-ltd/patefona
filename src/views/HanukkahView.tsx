import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { motion, useAnimationControls, useReducedMotion } from "framer-motion";
import type { Lang, Prefs } from "../lib/usePreferences";
import { cn } from "../lib/cn";

type ExhibitCopy = [title: string, story: string, action: string, firstResult: string, secondResult: string];

interface Exhibit {
  id: string;
  en: ExhibitCopy;
  ru: ExhibitCopy;
  notes?: number[];
  wave?: OscillatorType;
}

const EXHIBITS: Exhibit[] = [
  { id: "receiver", en: ["The last receiver", "Every station on the dial has gone quiet. At the far end, someone is still taking requests.", "Tune the dial", "Haifa calling. Is anyone still listening?", "The request was for another hour of broadcasting."], ru: ["Последний приёмник", "Все станции на шкале замолчали. На самом краю ещё принимают заявки.", "Повернуть ручку", "Говорит Хайфа. Кто-нибудь ещё слушает?", "Поступила заявка на ещё один час эфира."] },
  { id: "televisor", en: ["The mechanical televisor", "The picture is thirty lines high. That is enough for one flame, provided it stands still.", "Lock the picture", "Frame locked. The flame declined to stand still.", "The camera has agreed to call the flicker a special effect."], ru: ["Механический телевизор", "В кадре тридцать строк. Для одного пламени хватит, если оно будет стоять смирно.", "Поймать кадр", "Кадр пойман. Пламя отказалось стоять смирно.", "Оператор согласился считать мерцание спецэффектом."] },
  { id: "shellac", en: ["The shellac archive", "The disc has a crack at the third bar. The drummer heard it once and insisted on keeping it.", "Lower the needle", "78 rpm. The crack is now in the rhythm section.", "Side B includes the same crack, in a different key."], ru: ["Шеллаковый архив", "На третьем такте пластинка треснула. Барабанщик услышал и настоял, чтобы так и оставили.", "Опустить иглу", "78 оборотов. Трещина теперь в ритм-секции.", "На стороне Б та же трещина, в другой тональности."], notes: [196, 233, 294, 262], wave: "triangle" },
  { id: "opera", en: ["Opera by telephone", "The soprano is across town. The operator has promised to keep everyone else off the line.", "Ring the soprano", "She picked up on the high note.", "The operator is charging for the encore."], ru: ["Опера по телефону", "Сопрано на другом конце города. Телефонистка обещала никого больше не соединять.", "Позвонить сопрано", "Она сняла трубку на верхней ноте.", "Телефонистка выставила счёт за бис."], notes: [392, 494, 587, 784], wave: "sine" },
  { id: "harpsichord", en: ["Harpsichord bulletin", "The telegraph key broke. The morning bulletin will be plucked in D minor.", "Pluck the bulletin", "News received. The weather is in the left hand.", "The right hand denies there was ever a cloud."], ru: ["Сводка для клавесина", "Телеграфный ключ сломался. Утренние новости исполняются в ре миноре.", "Сыграть сводку", "Новости приняты. Погода — в левой руке.", "Правая рука отрицает сам факт облачности."], notes: [293.66, 349.23, 440, 587.33], wave: "triangle" },
  { id: "organ", en: ["Organ on emergency power", "The mains failed at vespers. The organist connected eight pipes to the reserve.", "Open the organ stop", "Three pipes responding. Nobody tell the power company.", "The building trembled. The meter reported a modest evening."], ru: ["Орган на аварийном питании", "К вечерней службе отключили электричество. Органист подключил восемь труб к резерву.", "Открыть регистр", "Три трубы отвечают. Только не говорите электрикам.", "Здание задрожало. Счётчик доложил, что вечер прошёл спокойно."], notes: [130.81, 164.81, 196], wave: "sine" },
  { id: "wire", en: ["The midnight wire", "The bulletin travels by Morse. Anything the operator cannot spell is transmitted as a pause.", "Key the wire", "···  −−−  ···   /   STILL ON AIR", "Confirmation received. The pause was especially clear."], ru: ["Полуночный телеграф", "Сводка идёт азбукой Морзе. Если телеграфист не знает слова, он передаёт паузу.", "Передать сигнал", "···  −−−  ···   /   ЭФИР ПРОДОЛЖАЕТСЯ", "Подтверждение получено. Паузу особенно хорошо разобрали."] },
  { id: "cinema", en: ["Newsreel of tomorrow", "Film is scarce. The same tram passes in every shot, including the one about the end of the world.", "Advance the film", "Frame 48. The tram is still running.", "Frame 49. It has stopped to let the apocalypse cross."], ru: ["Завтрашняя кинохроника", "Плёнки мало. Во всех кадрах едет один трамвай, включая кадр о конце света.", "Прокрутить плёнку", "Кадр 48. Трамвай всё ещё едет.", "Кадр 49. Трамвай пропускает конец света."] },
  { id: "canteen", en: ["The canteen ledger", "One jar of oil. Eight doughnuts. The station accountant would prefer that nobody write this down.", "Break open a sufganiyah", "Strawberry jam. Entered as nonessential transmitter fluid.", "The second half has been transferred to the night shift."], ru: ["Книга учёта буфета", "Один кувшин масла. Восемь пончиков. Бухгалтер просил нигде об этом не писать.", "Разломить суфганию", "Клубничное варенье. Записали как вспомогательную жидкость передатчика.", "Вторую половину списали на ночную смену."] },
  { id: "end", en: ["After the end", "The world ended at 23:59. The midnight program started on time.", "Leave a message on air", "To the next shift: the oil is in the cupboard.", "Message logged. No forwarding address required."], ru: ["После конца света", "Мир кончился в 23:59. Полуночная передача началась по расписанию.", "Оставить сообщение в эфире", "Следующей смене: масло в шкафу.", "Сообщение записано. Обратный адрес не требуется."] },
];

const LIGHT_ORDER = [8, 7, 6, 5, 0, 4, 3, 2, 1];
const LIGHTING_TIMES = [
  "04T15:54", "05T17:14", "06T16:54", "07T16:54",
  "08T16:54", "09T16:54", "10T16:54", "11T15:55",
].map((time) => Date.parse(`2026-12-${time}:00+02:00`));
const ENDS_AT = Date.parse("2026-12-12T17:16:00+02:00");
const DECORATION_PREF = "pf:hn:hidden";
const DREIDEL_FACES = ["נ", "ג", "ה", "פ"];
const DREIDEL_MESSAGES = {
  en: ["No fault found.", "Carry on broadcasting.", "Accounting objects.", "Miracle approved."],
  ru: ["Сбой не найден.", "Продолжайте вещание.", "Бухгалтерия возражает.", "Чудо утверждено."],
};

function initialLights() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("hn") === "preview") {
    return Math.max(0, Math.min(8, Math.trunc(Number(params.get("hn-lights") || 8)) || 0));
  }
  const now = Date.now();
  return now >= ENDS_AT ? 8 : LIGHTING_TIMES.filter((start) => start <= now).length;
}

function exhibitFromHash() {
  return Math.max(0, EXHIBITS.findIndex(({ id }) => `#${id}` === window.location.hash));
}

function decorationsHidden() {
  try {
    return localStorage.getItem(DECORATION_PREF) === "1";
  } catch {
    return false;
  }
}

function Tubes({ count, lang }: { count: number; lang: Lang }) {
  return (
    <div className="hn-tubes" role="img" aria-label={lang === "ru" ? `${count} из 8 ламп` : `${count} of 8 lights`}>
      {LIGHT_ORDER.map((number) => (
        <span
          key={number}
          className={cn("hn-tube", number === 0 && "hn-shamash", count > 0 && number <= count && "hn-lit")}
        >
          <i><b /></i>
          <small>{number === 0 ? "S" : `0${number}`}</small>
        </span>
      ))}
    </div>
  );
}

function useExhibitAudio() {
  const context = useRef<AudioContext | null>(null);
  const tones = useRef(new Set<OscillatorNode>());
  const request = useRef(0);

  const stop = useCallback(() => {
    request.current += 1;
    for (const tone of tones.current) tone.stop();
    tones.current.clear();
  }, []);

  async function play(exhibit: Exhibit) {
    stop();
    if (!exhibit.notes || !exhibit.wave || !window.AudioContext) return;

    const currentRequest = request.current;
    try {
      const audio = (context.current ??= new AudioContext());
      if (audio.state === "suspended") await audio.resume();
      if (currentRequest !== request.current) return;

      const organ = exhibit.id === "organ";
      const now = audio.currentTime;
      for (const [index, frequency] of exhibit.notes.entries()) {
        const start = now + (organ ? 0 : index * 0.15);
        const end = start + (organ ? 0.75 : 0.26);
        const tone = audio.createOscillator();
        const gain = audio.createGain();

        tone.type = exhibit.wave;
        tone.frequency.value = frequency;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(organ ? 0.033 : 0.085, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, end);

        tone.connect(gain).connect(audio.destination);
        tone.onended = () => {
          tones.current.delete(tone);
          tone.disconnect();
          gain.disconnect();
        };
        tone.start(start);
        tones.current.add(tone);
        tone.stop(end);
      }
    } catch {
      if (currentRequest === request.current) stop();
      // The exhibit response is also available when audio cannot play.
    }
  }

  useEffect(() => () => {
    stop();
    const audio = context.current;
    context.current = null;
    if (audio && audio.state !== "closed") void audio.close().catch(() => {});
  }, [stop]);

  return { play, stop };
}

export function HanukkahView({ prefs }: { prefs: Prefs }) {
  const { lang, setLang } = prefs;
  const [lights, setLights] = useState(initialLights);
  const [hidden, setHidden] = useState(decorationsHidden);
  const [active, setActive] = useState(exhibitFromHash);
  const [step, setStep] = useState(0);
  const [dreidelFace, setDreidelFace] = useState<number | null>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const dreidelMotion = useAnimationControls();
  const signalMotion = useAnimationControls();
  const reducedMotion = useReducedMotion();
  const { play, stop } = useExhibitAudio();

  const label = (en: string, ru: string) => lang === "ru" ? ru : en;
  const exhibit = EXHIBITS[active];
  const [title, story, action, firstResult, secondResult] = exhibit[lang];
  const tabId = `exhibit-tab-${exhibit.id}`;
  const galleryHref = "#gallery";
  const nextLang = lang === "ru" ? "en" : "ru";

  useEffect(() => setLang(prefs.lang), [prefs.lang]);

  useEffect(() => {
    const previous = document.title;
    document.title = lang === "ru" ? "Последний эфир · Патефона" : "The Last Broadcast · Patefona";
    return () => { document.title = previous; };
  }, [lang]);

  useEffect(() => {
    function selectFromHash() {
      if (window.location.hash === "#gallery") return;
      stop();
      setActive(exhibitFromHash());
      setStep(0);
    }

    window.addEventListener("hashchange", selectFromHash);
    return () => window.removeEventListener("hashchange", selectFromHash);
  }, [stop]);

  function select(index: number) {
    stop();
    setActive(index);
    setStep(0);
    const url = new URL(window.location.href);
    url.hash = EXHIBITS[index].id;
    window.history.replaceState(window.history.state, "", url);
  }

  function moveTab(event: KeyboardEvent<HTMLElement>) {
    const last = EXHIBITS.length - 1;
    const targets: Record<string, number> = {
      ArrowLeft: (active + last) % EXHIBITS.length,
      ArrowRight: (active + 1) % EXHIBITS.length,
      Home: 0,
      End: last,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    const index = targets[event.key];
    event.preventDefault();
    select(index);
    tabs.current[index]?.focus();
  }

  function toggleLanguage() {
    const url = new URL(window.location.href);
    url.searchParams.set("lang", nextLang);
    window.history.replaceState(window.history.state, "", url);
    setLang(nextLang);
    prefs.setLang(nextLang);
  }

  function toggleDecorations() {
    const next = !hidden;
    setHidden(next);
    try {
      localStorage.setItem(DECORATION_PREF, next ? "1" : "0");
    } catch {
      // The toggle still works for this visit when storage is unavailable.
    }
  }

  function runExhibit() {
    setStep((previous) => previous === 1 ? 2 : 1);
    if (!reducedMotion) {
      void signalMotion.start({ opacity: [0.3, 1], transition: { duration: 0.24, ease: "easeOut" } });
    }
    void play(exhibit);
  }

  function spinDreidel() {
    setDreidelFace(Math.floor(Math.random() * DREIDEL_FACES.length));
    if (!reducedMotion) {
      void dreidelMotion.start({
        rotateY: [0, 360, 720],
        y: [0, -8, 0],
        transition: { duration: 0.42, ease: "easeOut" },
      });
    }
  }

  return (
    <div className="hn-demo-page">
      <div className="hn-demo" lang={lang}>
        <header className="hn-exhibit-header">
          <a href="/air">{label("← Patefona", "← Патефона")}</a>
          <button
            type="button"
            id="exhibit-language"
            lang={nextLang}
            aria-label={label("Русский", "English")}
            onClick={toggleLanguage}
          >
            {nextLang.toUpperCase()}
          </button>
        </header>

        <section className="hn-intro" id="gallery" aria-labelledby="hn-gallery-title">
          <p className="hn-kicker">{label(
            "HAIFA · DECEMBER 1926 · AN IMAGINARY STATION",
            "ХАЙФА · ДЕКАБРЬ 1926 · ВЫМЫШЛЕННАЯ СТАНЦИЯ",
          )}</p>
          <h1 id="hn-gallery-title">{label("The Last Broadcast", "Последний эфир")}</h1>
          <p>{label(
            "The ministry allotted oil for one night. The station put ten programs on the schedule.",
            "Министерство выделило масло на одну ночь. Станция поставила в сетку десять передач.",
          )}</p>
        </section>

        <div className="hn-toggle">
          <button type="button" onClick={toggleDecorations}>
            {hidden ? label("Show decorations", "Показать украшения") : label("Hide decorations", "Скрыть украшения")}
          </button>
        </div>
        {!hidden && (
          <a className="hn-garland" href={galleryHref} aria-label={label("Open Hanukkah gallery", "Открыть ханукальную галерею")}>
            <svg viewBox="0 0 800 30" aria-hidden="true">
              {Array.from({ length: 8 }, (_, i) => (
                <g key={i}>
                  <path d={`M${i * 100} 1q50 25 100 0`} />
                  <ellipse cx={i * 100 + 50} cy="18" rx="3" ry="5" />
                </g>
              ))}
            </svg>
          </a>
        )}

        <div className="hn-exhibit-lamp">
          <div id="bank">
            {!hidden && (
              <div className="hn-lamp-caption">
                <a className="hn-bank-label" href={galleryHref}>
                  {label("MIRACLE CIRCUIT", "ЦЕПЬ ЧУДА")} · 0{lights}/08
                </a>
                <span className="hn-keepsakes" aria-hidden="true"><i className="hn-doughnut" /><i className="hn-jug" /></span>
              </div>
            )}
            <Tubes count={lights} lang={lang} />
          </div>
          <div className="hn-night-label">
            <label htmlFor="night">{label("Preview night", "Посмотреть ночь")}</label>
            <output id="number" htmlFor="night">{lights} / 8</output>
          </div>
          <input id="night" type="range" min={0} max={8} value={lights} onChange={(event) => setLights(event.target.valueAsNumber)} />
        </div>

        <nav
          id="exhibit-tuner"
          className="hn-tuner"
          role="tablist"
          aria-label={label("Choose a broadcast", "Выберите передачу")}
          onKeyDown={moveTab}
        >
          {EXHIBITS.map((item, index) => {
            const number = String(index + 1).padStart(2, "0");
            return (
              <button
                key={item.id}
                ref={(button) => { tabs.current[index] = button; }}
                id={`exhibit-tab-${item.id}`}
                type="button"
                role="tab"
                aria-label={`${number} · ${item[lang][0]}`}
                aria-controls="exhibit-scene"
                aria-selected={active === index}
                tabIndex={active === index ? 0 : -1}
                onClick={() => select(index)}
              >
                {number}
              </button>
            );
          })}
        </nav>

        <section id="exhibit-scene" className="hn-scene" role="tabpanel" tabIndex={0} aria-labelledby={tabId} data-scene={exhibit.id} data-step={step}>
          <div className="hn-art" aria-hidden="true">
            <div className="hn-machine">
              <span className="hn-instrument" />
              <motion.span className="hn-signal" id="exhibit-signal" animate={signalMotion} />
            </div>
            <div className="hn-object"><span className="hn-doughnut" /><span className="hn-jug" /></div>
          </div>
          <div className="hn-scene-copy">
            <h2 id="exhibit-title">{title}</h2>
            <p id="exhibit-story">{story}</p>
            <button id="exhibit-action" type="button" onClick={runExhibit}>
              {action}{exhibit.notes ? label(" (sound)", " (звук)") : ""}
            </button>
            <p id="exhibit-result" role="status">{step === 1 ? firstResult : step === 2 ? secondResult : ""}</p>
          </div>
        </section>

        {!hidden && (
          <div className="hn-exhibit-decorations">
            <div className="hn-oil">
              <span>{label("OIL RESERVE", "ЗАПАС МАСЛА")}</span>
              <i aria-hidden="true" />
              <small>{label("100% · STILL FULL", "100% · ВСЁ ЕЩЁ ПОЛОН")}</small>
            </div>
            <a className="hn-stamp" href={galleryHref}>
              {label("MIRACLE APPROVED RETROACTIVELY", "ЧУДО УТВЕРЖДЕНО ЗАДНИМ ЧИСЛОМ")}
            </a>
          </div>
        )}

        <footer>
          <div className="hn-memo">
            <small>{label("INTERNAL MEMORANDUM № 08", "СЛУЖЕБНАЯ ЗАПИСКА № 08")}</small>
            <p>{label(
              "The oil was supposed to last one day. Accounting has been notified.",
              "Масла должно было хватить на сутки. Бухгалтерия уведомлена.",
            )}</p>
            <motion.button
              type="button"
              className="hn-spin"
              animate={dreidelMotion}
              aria-label={label("Spin the dreidel", "Вращать савивон")}
              onClick={spinDreidel}
            >
              {dreidelFace === null ? "פ" : DREIDEL_FACES[dreidelFace]}
            </motion.button>
            <span aria-live="polite">{dreidelFace === null ? "" : DREIDEL_MESSAGES[lang][dreidelFace]}</span>
            <p><a href={galleryHref}>{label("Open the Hanukkah gallery", "Открыть ханукальную галерею")}</a></p>
          </div>
          {!hidden && (
            <a className="hn-footer" href={galleryHref}>
              {label("Powered by an accounting discrepancy.", "Работает на бухгалтерском расхождении.")}
            </a>
          )}
          <div className="hn-exhibit-footer">
            <a href="/air">{label("Return to the broadcast", "Вернуться в эфир")}</a>
            <a href="https://bernstein.run/blog/miracles-with-receipts">
              {label("Miracles with Receipts at Bernstein ↗", "Ханукальная выставка Bernstein ↗")}
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
}
