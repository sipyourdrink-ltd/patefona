import { useId } from "react";
import { SLEEP_MINUTES, type SleepTimerState } from "../lib/useSleepTimer";
import type { Lang } from "../lib/usePreferences";
import "../styles/sleep-timer.css";

const COPY = {
  en: { label: "Sleep timer", off: "Off", minutes: (n: number) => `${n} min`, remaining: (n: number) => `Pauses in ${n} min`, note: "For this listening session" },
  ru: { label: "Таймер сна", off: "Выключен", minutes: (n: number) => `${n} мин`, remaining: (n: number) => `Пауза через ${n} мин`, note: "Для этого сеанса прослушивания" },
  "zh-Hans": { label: "睡眠定时器", off: "关闭", minutes: (n: number) => `${n} 分钟`, remaining: (n: number) => `${n} 分钟后暂停`, note: "仅用于本次收听" },
  hi: { label: "स्लीप टाइमर", off: "बंद", minutes: (n: number) => `${n} मिनट`, remaining: (n: number) => `${n} मिनट में रुकेगा`, note: "इस सुनने के सत्र के लिए" },
} satisfies Record<Lang, { label: string; off: string; minutes: (n: number) => string; remaining: (n: number) => string; note: string }>;

export function SleepTimer({ timer, lang }: { timer: SleepTimerState; lang: Lang }) {
  const id = useId();
  const copy = COPY[lang];
  return (
    <div className="sleep-timer">
      <label htmlFor={id}>{copy.label}</label>
      <select id={id} value={timer.minutes} onChange={event => {
        const minutes = Number(event.target.value);
        if (minutes === 0) timer.cancel(); else timer.start(minutes);
      }} aria-describedby={`${id}-note`}>
        <option value={0}>{copy.off}</option>
        {SLEEP_MINUTES.map(minutes => <option key={minutes} value={minutes}>{copy.minutes(minutes)}</option>)}
      </select>
      <span id={`${id}-note`} className="sleep-timer__note">
        {timer.running ? copy.remaining(timer.remainingMinutes) : copy.note}
      </span>
    </div>
  );
}
