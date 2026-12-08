import { useEffect, useState } from "react";
import type { Channel } from "./usePreferences";

export interface NowPlaying {
  title?: string;
  artist?: string;
  album?: string;
  licence?: string;
  programme?: string;
  time?: string;
  until?: string;
}

export interface ScheduleSlot {
  time?: string;
  program?: string;
  title?: string;
  artist?: string;
}

export function useNowPlaying(channel: Channel) {
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [schedule, setSchedule] = useState<ScheduleSlot[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function fetchNow() {
      try {
        const res = await fetch(`/data/radio.json?channel=${channel}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setNow(data.now || data.current || null);
        setSchedule(data.schedule || data.next || []);
      } catch {
        /* silent — falls back to last known */
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchNow();
    const id = setInterval(fetchNow, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [channel]);

  return { now, schedule, loading };
}
