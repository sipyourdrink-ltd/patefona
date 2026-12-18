import { useCallback, useEffect, useRef, useState } from "react";

export const SLEEP_MINUTES = [15, 30, 60] as const;
type Duration = (typeof SLEEP_MINUTES)[number];

/** A listening-session deadline: route changes and throttled ticks cannot extend it. */
export function useSleepTimer(onExpire: () => void, enabled = true) {
  const expire = useRef(onExpire);
  expire.current = onExpire;
  const [deadline, setDeadline] = useState<number | null>(null);
  const [minutes, setMinutes] = useState<Duration | 0>(0);
  const [remainingMinutes, setRemainingMinutes] = useState(0);

  const cancel = useCallback(() => {
    setDeadline(null);
    setMinutes(0);
    setRemainingMinutes(0);
  }, []);

  const start = useCallback((duration: number) => {
    if (!enabled || !SLEEP_MINUTES.includes(duration as Duration)) return;
    setMinutes(duration as Duration);
    setRemainingMinutes(duration);
    setDeadline(Date.now() + duration * 60_000);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) { cancel(); return; }
    if (deadline === null) return;
    let timeout: number | undefined;
    let finished = false;
    const check = () => {
      window.clearTimeout(timeout);
      if (finished) return;
      const left = deadline - Date.now();
      if (left <= 0) {
        finished = true;
        cancel();
        expire.current();
        return;
      }
      setRemainingMinutes(Math.ceil(left / 60_000));
      // The UI displays minutes. Wake at the next boundary, not every second.
      timeout = window.setTimeout(check, Math.min(left, left % 60_000 || 60_000));
    };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      finished = true;
      window.clearTimeout(timeout);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [deadline, enabled, cancel]);

  return { minutes, remainingMinutes, deadline: enabled ? deadline : null, running: enabled && deadline !== null, start, cancel };
}

export type SleepTimerState = ReturnType<typeof useSleepTimer>;
