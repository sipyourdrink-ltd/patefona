import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import { cn } from "../lib/cn";
import { I18N } from "../lib/i18n-full.js";
import type { Lang } from "../lib/usePreferences";

const PATCH_JACK_X = { clean: 244, warm: 356, am: 468 } as const;
type Lamp = keyof typeof PATCH_JACK_X;
type Copy = (typeof I18N)[Lang];

const LAMPS = ["clean", "warm", "am"] as const;
const FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";
const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function patchCordPath(x: number) {
  const out = 108;
  const y = 152;
  const distance = x - out;
  const sag = 46 + Math.round(distance * 0.08);
  return `M ${out} ${y} C ${Math.round(out + distance * 0.28)} ${y + sag}, ${Math.round(out + distance * 0.72)} ${y + sag}, ${x} ${y}`;
}

function Tube({ x, glow, label }: { x: number; glow: number; label: string }) {
  return (
    <g className="rear-tube" transform={`translate(${x}, 64)`}>
      <rect x="-22" y="-34" width="44" height="58" rx="18" fill="#120F0D" stroke="#5A4B3C" strokeWidth="1.4" />
      <rect x="-14" y="-22" width="28" height="32" rx="4" fill="#1D1815" stroke="#6E5D4B" strokeWidth="1" />
      <line x1="-16" y1="-24" x2="16" y2="-24" stroke="#8C7A65" strokeWidth="1.2" />
      <line x1="-16" y1="10" x2="16" y2="10" stroke="#8C7A65" strokeWidth="1.2" />
      <circle className="rear-tube__halo" cx="0" cy="-4" r="15" fill="#E89B3C" fillOpacity={(glow * 0.42).toFixed(2)} />
      <path className="rear-tube__fil" d="M -5 8 L 0 -8 L 5 8" fill="none" stroke="#FFB347" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" strokeOpacity={Math.min(1, glow + 0.15).toFixed(2)} />
      <rect x="-18" y="22" width="36" height="8" rx="2" fill="#3C3229" stroke="#6E5D4B" strokeWidth="1" />
      <text x="0" y="44" textAnchor="middle" fill="#B9AE9C" fontSize="9.5" fontFamily={FONT} letterSpacing="0.06em">{label}</text>
    </g>
  );
}

function RearDiagram({ t, lamp, pulse }: { t: Copy; lamp?: Lamp; pulse: number }) {
  const target = lamp && PATCH_JACK_X[lamp];
  const cord = target === undefined ? undefined : patchCordPath(target);
  const detectorGlow = lamp === "am" ? 0.95 : lamp === "warm" ? 0.78 : 0.26;
  const triodeGlow = lamp === "warm" ? 0.94 : lamp === "am" ? 0.52 : 0.24;
  const rectifierGlow = lamp === "clean" ? 0.34 : 0.72;

  return (
    <div className="rear-chassis__svg-wrap">
      {/* The longest cord and its shadow extend below the 194-unit cover to y=216.5. */}
      <svg className="rear-svg" viewBox="0 0 720 220" aria-hidden="true" focusable="false">
        <rect x="4" y="4" width="712" height="190" rx="8" fill="#1B1714" stroke="#473C32" strokeWidth="1.5" />
        {Array.from({ length: 16 }, (_, index) => {
          const x = 36 + index * 16;
          return <rect key={x} x={x} y="22" width="7" height="32" rx="3.5" fill="#0B0908" stroke="rgba(255,255,255,0.06)" strokeWidth="0.8" />;
        })}

        <g key={pulse}>
          <Tube x={356} glow={detectorGlow} label={t.rearTube0} />
          <Tube x={448} glow={triodeGlow} label={t.rearTube1} />
          <Tube x={540} glow={rectifierGlow} label={t.rearTube2} />
        </g>

        <g transform="translate(108, 152)">
          <circle r="13" fill="#171412" stroke="#C59B5F" strokeWidth="2" />
          <circle r="6.5" fill="#090807" stroke="#D5B27C" strokeWidth="1.4" />
          <text x="0" y="-20" textAnchor="middle" fill="#D8CEBC" fontSize="9" fontFamily={FONT} letterSpacing="0.06em">{t.rearPatchOut}</text>
        </g>
        {LAMPS.map((mode) => {
          const active = lamp === mode;
          return (
            <g key={mode} transform={`translate(${PATCH_JACK_X[mode]}, 152)`}>
              <circle r="13" fill="#171412" stroke={active ? "#E2A44C" : "#7E705E"} strokeWidth={active ? "2.2" : "1.5"} />
              <circle r="6.5" fill="#090807" stroke="#A6937C" strokeWidth="1.4" />
              <text x="0" y="-20" textAnchor="middle" fill={active ? "#F3EAD8" : "#B9AE9C"} fontSize="9" fontFamily={FONT} letterSpacing="0.08em">{t[`lampShort_${mode}`].toUpperCase()}</text>
            </g>
          );
        })}

        <g transform="translate(636, 62)">
          <rect x="-56" y="-36" width="116" height="154" rx="5" fill="#151210" stroke="#3D332A" strokeWidth="1" />
          <circle cx="-18" cy="-4" r="11" fill="#231E1A" stroke="#9E8B74" strokeWidth="1.6" />
          <circle cx="-18" cy="-4" r="3.2" fill="#D5B27C" />
          <line x1="-31" y1="-4" x2="-29" y2="-4" stroke="#9E8B74" strokeWidth="2" />
          <line x1="-7" y1="-4" x2="-5" y2="-4" stroke="#9E8B74" strokeWidth="2" />
          <text x="-18" y="18" textAnchor="middle" fill="#B9AE9C" fontSize="8.5" fontFamily={FONT}>{t.rearBnc}</text>

          <circle cx="30" cy="-4" r="8.5" fill="#2A221B" stroke="#B79258" strokeWidth="1.6" />
          <line x1="25" y1="-4" x2="35" y2="-4" stroke="#B79258" strokeWidth="1.5" />
          <text x="30" y="18" textAnchor="middle" fill="#B9AE9C" fontSize="8.5" fontFamily={FONT}>{t.rearAnt}</text>

          <circle cx="6" cy="68" r="8.5" fill="#22201D" stroke="#8C9A8E" strokeWidth="1.6" />
          <circle cx="6" cy="68" r="3" fill="#8C9A8E" />
          <text x="6" y="90" textAnchor="middle" fill="#B9AE9C" fontSize="8.5" fontFamily={FONT}>{t.rearEarth}</text>
        </g>
        {cord && <g>
          <path d={cord} fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth="8.5" strokeLinecap="round" transform="translate(0, 4)" />
          <path className="rear-cord-body" d={cord} fill="none" stroke="#8C3B2B" strokeWidth="6.5" strokeLinecap="round" />
          <path className="rear-cord-weave" d={cord} fill="none" stroke="#D7B377" strokeWidth="2" strokeDasharray="3 5" strokeLinecap="round" />
          <circle cx="108" cy="152" r="5.5" fill="#C9A25B" />
          <circle className="rear-cord-plug" cx={target} cy="152" r="5.5" fill="#E2B665" />
        </g>}
      </svg>
    </div>
  );
}

type AudioContextSource = AudioContext | (() => AudioContext) | null;

function playServiceSound(source: AudioContextSource | undefined, sound: "open" | "close" | "degauss") {
  if (!source) return;
  try {
    const ctx = typeof source === "function" ? source() : source;
    void ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + (sound === "degauss" ? 0.01 : 0.005);

    function tone(type: OscillatorType, from: number, to: number, gain: number, start: number, sweep: number, decay: number, end: number, floor: number) {
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      if (sweep) osc.frequency.exponentialRampToValueAtTime(to, start + sweep);
      envelope.gain.setValueAtTime(gain, start);
      envelope.gain.exponentialRampToValueAtTime(floor, start + decay);
      osc.connect(envelope).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + end);
    }

    if (sound === "degauss") {
      tone("sine", 108, 52, 0.11, t0, 0.34, 0.36, 0.38, 0.0008);
      tone("sine", 440, 440, 0.045, t0 + 0.06, 0, 0.36, 0.38, 0.0006);
    } else {
      const opening = sound === "open";
      tone("triangle", opening ? 190 : 240, opening ? 82 : 110, 0.08, t0, 0.045, 0.05, 0.055, 0.0008);
    }
  } catch {
    // The panel still works when the supplied audio context is unavailable.
  }
}

function useReducedMotionPreference() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && (window.matchMedia?.(MOTION_QUERY).matches ?? false));
  useEffect(() => {
    const query = window.matchMedia?.(MOTION_QUERY);
    if (!query) return;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

function AnimatedRearFace({ className, children }: { className: string; children: ReactNode }) {
  const present = useIsPresent();
  const faceRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (faceRef.current) faceRef.current.inert = !present;
  }, [present]);

  return (
    <motion.div
      ref={faceRef}
      className={className}
      aria-hidden={!present || undefined}
      initial={{ rotateY: 90, opacity: 0 }}
      animate={{ rotateY: 0, opacity: 1 }}
      exit={{ rotateY: 90, opacity: 0 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

interface RearPanelProps {
  isFlipped: boolean;
  onFlip: () => void;
  lang?: Lang;
  lamp?: Lamp;
  availableLamps?: readonly Lamp[];
  onSelectLamp?: (lamp: Lamp) => void;
  airplayActive?: boolean;
  dspDisabled?: boolean;
  amReason?: string;
  audioCtx?: AudioContextSource;
  cabinetRef?: RefObject<HTMLElement>;
  flipButtonRef?: RefObject<HTMLButtonElement>;
  isAirActive?: boolean;
}

export function RearPanel({
  isFlipped,
  onFlip,
  lang = "ru",
  lamp,
  availableLamps,
  onSelectLamp,
  airplayActive = false,
  dspDisabled = false,
  amReason,
  audioCtx,
  cabinetRef,
  flipButtonRef,
  isAirActive = true,
}: RearPanelProps) {
  const t = I18N[lang];
  const reducedMotion = useReducedMotionPreference();
  const [selectedLamp, setSelectedLamp] = useState<Lamp>("warm");
  const [logIndex, setLogIndex] = useState(0);
  const [pulse, setPulse] = useState(0);
  const [degaussing, setDegaussing] = useState(false);
  const pulseTimer = useRef<number>();
  const chordFocused = useRef(false);
  const pointerEngaged = useRef(false);
  const previousSide = useRef(isFlipped);
  const panelRef = useRef<HTMLDivElement>(null);
  const serviceButtonRef = useRef<HTMLButtonElement>(null);
  const jackRefs = useRef<Partial<Record<Lamp, HTMLButtonElement | null>>>({});
  const amDisabled = airplayActive || dspDisabled;
  const supported = availableLamps ?? LAMPS;
  const selectable = LAMPS.filter((mode) => supported.includes(mode) && (mode !== "am" || !amDisabled));
  const previousSelectable = useRef(selectable);
  const selected = lamp ?? selectedLamp;
  const activeLamp = !availableLamps || selectable.includes(selected) ? selected : undefined;
  const tabbableLamp = activeLamp && selectable.includes(activeLamp) ? activeLamp : selectable[0];

  useEffect(() => {
    if (previousSide.current === isFlipped) return;
    previousSide.current = isFlipped;
    playServiceSound(audioCtx, isFlipped ? "open" : "close");
  }, [audioCtx, isFlipped]);

  useLayoutEffect(() => {
    const focused = document.activeElement;
    const openedFromButton = isFlipped && focused === flipButtonRef?.current;
    const lostFocusedJack = isFlipped && focused && previousSelectable.current.some(
      (mode) => jackRefs.current[mode] === focused && !selectable.includes(mode),
    );
    previousSelectable.current = selectable;
    if (!openedFromButton && !chordFocused.current && !lostFocusedJack) return;
    chordFocused.current = false;
    const rearControl = tabbableLamp ? jackRefs.current[tabbableLamp] : serviceButtonRef.current;
    (isFlipped ? rearControl : flipButtonRef?.current)?.focus({ preventScroll: true });
  }, [isFlipped, flipButtonRef, selectable, tabbableLamp]);

  useEffect(() => () => window.clearTimeout(pulseTimer.current), []);

  useEffect(() => {
    if (!isAirActive) return;
    const cabinet = cabinetRef?.current;
    const air = cabinet?.closest("#view-air") ?? cabinet;
    const interactive = (element: Element | null) => element?.closest("button, a, input, select, textarea, [role='radio'], [role='slider'], [contenteditable]");

    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      pointerEngaged.current = target instanceof Element && Boolean(air?.contains(target)) && !interactive(target);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const active = document.activeElement;
      if (event.key === "Escape" && isFlipped && (cabinet?.contains(active) || panelRef.current?.contains(active))) {
        event.preventDefault();
        chordFocused.current = true;
        onFlip();
        return;
      }
      if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      if (interactive(active)) pointerEngaged.current = false;
      const focusedOnSurface = active === document.body || active === document.getElementById("main") || active === cabinet;
      if (!pointerEngaged.current || !focusedOnSurface) return;
      event.preventDefault();
      pointerEngaged.current = false;
      chordFocused.current = true;
      onFlip();
    }

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [cabinetRef, isAirActive, isFlipped, onFlip]);

  function selectLamp(mode: Lamp) {
    if (!selectable.includes(mode)) return;
    playServiceSound(audioCtx, "open");
    if (lamp === undefined) setSelectedLamp(mode);
    onSelectLamp?.(mode);
    jackRefs.current[mode]?.focus({ preventScroll: true });
  }

  function moveJack(event: KeyboardEvent<HTMLButtonElement>, mode: Lamp) {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !backward) return;
    event.preventDefault();
    const current = selectable.indexOf(mode);
    const next = (current + (forward ? 1 : -1) + selectable.length) % selectable.length;
    selectLamp(selectable[next]);
  }

  function calibrate() {
    setLogIndex((index) => (index + 1) % t.rearLogs.length);
    playServiceSound(audioCtx, "degauss");
    if (reducedMotion) return;
    window.clearTimeout(pulseTimer.current);
    setPulse((index) => index + 1);
    setDegaussing(true);
    pulseTimer.current = window.setTimeout(() => setDegaussing(false), 420);
  }

  const className = cn("set__rear", !reducedMotion && degaussing && "is-degaussing");
  const chassis = (
    <div className="rear-chassis" ref={panelRef}>
      <div className="rear-chassis__top">
        <span className="rear-screw" aria-hidden="true" />
        <span className="rear-chassis__plate">{t.rearTitle}</span>
        <span className="rear-screw" aria-hidden="true" />
      </div>
      <RearDiagram t={t} lamp={activeLamp} pulse={pulse} />
      <div className="rear-chassis__deck">
        <div className="rear-patch" role="radiogroup" aria-label={t.rearPatchAria}>
          <span className="rear-patch__label">{t.lamp}</span>
          <div className="rear-patch__btns">
            {LAMPS.map((mode) => {
              const disabled = !selectable.includes(mode);
              return (
                <button
                  key={mode}
                  ref={(node) => { jackRefs.current[mode] = node; }}
                  type="button"
                  role="radio"
                  className="rear-jack-btn"
                  data-rear-lamp={mode}
                  aria-checked={activeLamp === mode}
                  aria-disabled={disabled || undefined}
                  tabIndex={mode === tabbableLamp ? 0 : -1}
                  title={mode === "am" && supported.includes(mode) && amDisabled ? amReason : undefined}
                  onClick={disabled ? undefined : () => selectLamp(mode)}
                  onKeyDown={disabled ? undefined : (event) => moveJack(event, mode)}
                >
                  <span className="rear-jack-btn__dot" aria-hidden="true" />
                  <span>{t[`lamp_${mode}`]}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="rear-service">
          <button ref={serviceButtonRef} type="button" className="rear-cal-btn" id="rearCalBtn" aria-label={t.rearCalAria} onClick={calibrate}>
            <span className="rear-cal-btn__stud" aria-hidden="true" />
            <span>{t.rearCalBtn}</span>
          </button>
          <p className="rear-log" id="rearLogLine" aria-live="polite">{t.rearLogs[logIndex]}</p>
        </div>
        <div className="rear-stamp" role="note">
          <span className="rear-stamp__org">{t.rearStampOrg}</span>
          <strong className="rear-stamp__seal">{t.rearStampSeal}</strong>
          <span className="rear-stamp__ok">{t.rearStampStatus}</span>
        </div>
      </div>
      <div className="rear-chassis__bot">
        <span className="rear-screw" aria-hidden="true" />
        <button type="button" className="rack-flip" onClick={() => {
          chordFocused.current = true;
          onFlip();
        }}>
          {t.flipFrontBtn}
        </button>
        <span className="rear-screw" aria-hidden="true" />
      </div>
    </div>
  );

  if (reducedMotion) return isFlipped ? <div className={className}>{chassis}</div> : null;
  return (
    <AnimatePresence initial={false}>
      {isFlipped && <AnimatedRearFace key="rear" className={className}>{chassis}</AnimatedRearFace>}
    </AnimatePresence>
  );
}
