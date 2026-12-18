import { useId } from "react";
import { SLEEP_MINUTES, type SleepTimerState } from "../lib/useSleepTimer";
import type { Lang } from "../lib/usePreferences";
import type { SleepTransitionMode } from "../lib/sleepTransition";
import "../styles/sleep-timer.css";

const COPY = {
  en: { label: "Sleep timer", off: "Off", minutes: (n: number) => `${n} min`, remaining: (n: number) => `Pauses in ${n} min`,
    soften: "Softens in the final 5 min; fades out in the final minute", fade: "Fades out in the final minute", pause: "Timed pause only on this device" },
  ru: { label: "Таймер сна", off: "Выключен", minutes: (n: number) => `${n} мин`, remaining: (n: number) => `Пауза через ${n} мин`,
    soften: "Мягче в последние 5 мин; затихает в последнюю минуту", fade: "Затихает в последнюю минуту", pause: "На этом устройстве — только пауза по таймеру" },
  "zh-Hans": { label: "睡眠定时器", off: "关闭", minutes: (n: number) => `${n} 分钟`, remaining: (n: number) => `${n} 分钟后暂停`,
    soften: "最后 5 分钟柔化声音，最后 1 分钟逐渐静音", fade: "最后 1 分钟逐渐静音", pause: "此设备仅支持定时暂停" },
  hi: { label: "स्लीप टाइमर", off: "बंद", minutes: (n: number) => `${n} मिनट`, remaining: (n: number) => `${n} मिनट में रुकेगा`,
    soften: "आखिरी 5 मिनट में ध्वनि नरम होगी; आखिरी मिनट में धीरे-धीरे बंद होगी", fade: "आखिरी मिनट में आवाज़ धीरे-धीरे बंद होगी", pause: "इस डिवाइस पर केवल तय समय पर विराम" },
} satisfies Record<Lang, { label: string; off: string; minutes: (n: number) => string; remaining: (n: number) => string } & Record<SleepTransitionMode, string>>;

export function SleepTimer({ timer, lang, mode = "pause" }: { timer: SleepTimerState; lang: Lang; mode?: SleepTransitionMode }) {
  const id = useId();
  const copy = COPY[lang];
  return (
    <div className="sleep-timer" data-sleep-mode={mode}>
      <label htmlFor={id}>{copy.label}</label>
      <select id={id} value={timer.minutes} onChange={event => {
        const minutes = Number(event.target.value);
        if (minutes === 0) timer.cancel(); else timer.start(minutes);
      }} aria-describedby={`${id}-note`}>
        <option value={0}>{copy.off}</option>
        {SLEEP_MINUTES.map(minutes => <option key={minutes} value={minutes}>{copy.minutes(minutes)}</option>)}
      </select>
      <span id={`${id}-note`} className="sleep-timer__note">
        {timer.running && <>{copy.remaining(timer.remainingMinutes)} · </>}{copy[mode]}
      </span>
    </div>
  );
}
