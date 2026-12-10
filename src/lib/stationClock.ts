import { grid as adultGrid } from "../../app/radio/station.json";
import { grid as kidsGrid } from "../../app/radio/station-kids.json";

interface GridRow { days?: string | string[]; dates?: string[]; from: string; to: string; program: string }
export interface ProgrammeBlock { start: number; end: number; program: string }

const daySeconds = 86400;
const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// These declarative rows use the same UTC day as the deployed radio playout.
const minute = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

function dayparts(day: number, rows: readonly GridRow[]): ProgrammeBlock[] {
  const date = new Date(day * 1000);
  const iso = date.toISOString().slice(0, 10);
  const weekday = weekdays[date.getUTCDay()];
  const matching = rows.filter((row) => row.dates ? row.dates.includes(iso) : row.days === "*" || row.days?.includes(weekday));
  const boundaries = [...new Set(matching.flatMap((row) => [minute(row.from), minute(row.to)]))].sort((a, b) => a - b);
  const intervals: ProgrammeBlock[] = [];
  for (const [index, from] of boundaries.slice(0, -1).entries()) {
    // The rotator gives the last applicable row precedence (including weekends).
    const row = matching.filter((item) => minute(item.from) <= from && from < minute(item.to)).at(-1);
    if (row) intervals.push({ start: day + from * 60, end: day + boundaries[index + 1] * 60, program: row.program });
  }
  return intervals;
}

export function stationDayparts(at: number) {
  const day = Math.floor(at / daySeconds) * daySeconds;
  return dayparts(day, adultGrid);
}

export function radioProgrammeBlocks(at: number, count = 5, kids = false) {
  const day = Math.floor(at / daySeconds) * daySeconds;
  const blocks: ProgrammeBlock[] = [];
  for (const slot of [-1, 0, 1].flatMap((offset) => dayparts(day + offset * daySeconds, kids ? kidsGrid : adultGrid))) {
    const previous = blocks.at(-1);
    if (previous && previous.end === slot.start && previous.program === slot.program) previous.end = slot.end;
    else blocks.push(slot);
  }
  return blocks.filter((block) => block.end > at).slice(0, count);
}

export function utcClock(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(11, 16);
}
