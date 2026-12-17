import { useEffect, useState, type ReactNode } from "react";
import { I18N, PROGRAMS } from "../lib/i18n-full";
import { radioProgrammeBlocks } from "../lib/stationClock";
import type { Lang } from "../lib/usePreferences";
import { distributionReading, mountPath, playoutReading, snapshotTime, SNAPSHOT_LIFETIME, type Flavor, type Sample, type Scope } from "../lib/studioSignalPath";
import "../styles/studio-signal-path.css";

const TEXT = {
  en: {
    title: "Radio signal path", intro: "Compare the station grid, the playout declaration and the distribution snapshot. Refresh to read the public sources again.",
    scope: "Channel", flavor: "Signal path", eu: "Europe", world: "World", kids: "Kids", warm: "Warm", clean: "Clean",
    grid: "Station grid", playout: "Playout declaration", ice: "Icecast distribution", air: "Independent audio return",
    planned: "Scheduled", loading: "Reading…", missing: "Missing data", mismatch: "Channel mismatch", future: "Future slot",
    expired: "Slot has ended", stale: "Stale snapshot", declared: "Slot in effect", ambiguous: "Ambiguous mount",
    otherMounts: "Selected mount absent", listed: "Mount listed", noTitle: "Mount listed without an ICY title",
    noAir: "No independent measurement", noAirDetail: "A public aircheck would show whether audio reached this path.",
    undated: "Slot timing unknown",
    differs: "Declared programme differs from the current grid.", checked: "Checked", age: "snapshot age", seconds: "s",
    tv: "Television feed", slot: "Declared slot", evaluated: "Grid at", icy: "ICY title", refresh: "Refresh",
  },
  ru: {
    title: "Тракт радиосигнала", intro: "Сравните программу по сетке с тем, что объявил эфирный плеер и что показывает Icecast. Нажмите «Обновить», чтобы получить свежие данные.",
    scope: "Канал", flavor: "Тракт", eu: "Европа", world: "Мир", kids: "Детский", warm: "Ламповый", clean: "Чистый",
    grid: "Сетка станции", playout: "Эфирный плеер", ice: "Поток Icecast", air: "Контрольное прослушивание",
    planned: "Передача по плану", loading: "Чтение…", missing: "Нет данных", mismatch: "Канал не совпадает", future: "Будущий слот",
    expired: "Слот завершён", stale: "Устаревший снимок", declared: "Слот действует", ambiguous: "Неоднозначный поток",
    otherMounts: "Выбранный поток отсутствует", listed: "Поток в списке", noTitle: "Поток без названия ICY",
    noAir: "Нет независимого замера", noAirDetail: "Публичная контрольная запись показала бы, дошёл ли звук по этому тракту.",
    undated: "Время слота неизвестно",
    differs: "Заявленная программа отличается от текущей сетки.", checked: "Проверено", age: "возраст снимка", seconds: "с",
    tv: "Телевизионный поток", slot: "Заявленный слот", evaluated: "Сетка на", icy: "Название ICY", refresh: "Обновить",
  },
} as const;

function useSample(path: string, revision: number) {
  const [last, setLast] = useState<{ path: string; revision: number; sample: Sample } | null>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    async function read() {
      let data: unknown = null;
      let headers: Headers | undefined;
      try {
        const response = await fetch(path, { cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal });
        if (response.ok) { headers = response.headers; data = await response.json(); }
      } catch { /* The failed attempt still has an observation time. */ }
      finally { window.clearTimeout(timeout); }
      if (!active) return;
      const received = Math.floor(Date.now() / 1000);
      setLast({ path, revision, sample: { received, asOf: headers ? snapshotTime(headers, received) : received, data } });
    }
    void read();
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [path, revision]);
  return last?.path === path && last.revision === revision ? last.sample : null;
}

function stamp(seconds: number) {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
}

function period(start: number, end: number) {
  const a = stamp(start), b = stamp(end);
  return a + " – " + (a.slice(0, 10) === b.slice(0, 10) ? b.slice(11) : b) + " UTC";
}

function SignalRow({ name, state, label, children, note }: { name: string; state: string; label: string; children?: ReactNode; note?: string }) {
  return <div className="signal-row" data-state={state}>
    <dt>{name}</dt>
    <dd><strong className="signal-state">{label}</strong>{children}
      {note && <small className="signal-note">{note}</small>}
    </dd>
  </div>;
}

export function StudioSignalPath({ lang }: { lang: Lang }) {
  const t = TEXT[lang === "ru" ? "ru" : "en"];
  const [scope, setScope] = useState<Scope>("eu");
  const [flavor, setFlavor] = useState<Flavor>("warm");
  const [revision, setRevision] = useState(0);
  const [clock, setClock] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const tick = () => { if (!document.hidden) setClock(Math.floor(Date.now() / 1000)); };
    const timer = window.setInterval(tick, 1000);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", tick); document.removeEventListener("visibilitychange", tick); };
  }, []);
  const playoutPath = "/nowplaying-" + scope + ".json";
  const mount = mountPath(scope, flavor);
  const playout = useSample(playoutPath, revision);
  const icecast = useSample("/status-json.xsl", revision);
  const now = Math.max(clock, playout?.received ?? 0, icecast?.received ?? 0);
  const block = radioProgrammeBlocks(now, 1, scope === "kids").find((item) => item.start <= now);
  const p = playoutReading(playout, scope, now);
  const ice = distributionReading(icecast, mount, now);
  const programme = (key: string) => PROGRAMS[key as keyof typeof PROGRAMS]?.[lang === "ru" ? 0 : 1] ?? key;
  function observed(sample: Sample | null) {
    if (!sample) return undefined;
    const age = Math.max(0, Math.floor(now - sample.asOf));
    return t.checked + " " + stamp(sample.received) + " UTC" + (sample.data == null ? "" : " · " + t.age + " " + age + " " + t.seconds
      + (age >= SNAPSHOT_LIFETIME ? " · " + t.stale : ""));
  }
  return <section className="prose__sec signal-path" aria-labelledby="h-studio-live">
    <div className="studio-sec-head"><h2 className="prose__h2" id="h-studio-live">{t.title}</h2>
      <button type="button" className="btn btn--ghost" disabled={!playout && !icecast} onClick={() => setRevision((n) => n + 1)}>{t.refresh}</button>
    </div>
    <p className="prose__p">{t.intro}</p>
    <div className="signal-panel">
      <div className="signal-controls">
        <label>{t.scope}<select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          {(["eu", "world", "kids"] as const).map((key) => <option key={key} value={key}>{t[key]}</option>)}
        </select></label>
        <label>{t.flavor}<select value={flavor} onChange={(e) => setFlavor(e.target.value as Flavor)}>
          {(["warm", "clean"] as const).map((key) => <option key={key} value={key}>{t[key]}</option>)}
        </select></label>
        <code className="signal-mount">{mount}</code>
      </div>
      <dl className="signal-ledger">
        <SignalRow name={t.grid} state={block ? "planned" : "missing"} label={block ? t.planned : t.missing} note={t.evaluated + " " + stamp(now) + " UTC"}>
          {block && <><span className="signal-value">{programme(block.program)}</span><span className="signal-detail">{period(block.start, block.end)}</span></>}
        </SignalRow>
        <SignalRow name={t.playout} state={p.state} label={t[p.state]} note={observed(playout)}>
          {p.title && <span className="signal-value">{p.title}</span>}
          {p.start != null && p.end != null && <span className="signal-detail">{t.slot} · {period(p.start, p.end)}{p.program && " · " + programme(p.program)}</span>}
          {p.state === "declared" && p.program && block && p.program !== block.program && <span className="signal-detail">{t.differs}</span>}
          <code className="signal-source">{playoutPath}{p.hash && " · #" + p.hash}</code>
        </SignalRow>
        <SignalRow name={t.ice} state={ice.state} label={t[ice.state]} note={observed(icecast)}>
          {ice.title && <span className="signal-value">{t.icy} · {ice.title}</span>}
          <code className="signal-source">/status-json.xsl · {mount}</code>
        </SignalRow>
        <SignalRow name={t.air} state="unmeasured" label={t.noAir}><span className="signal-detail">{t.noAirDetail}</span></SignalRow>
      </dl>
    </div>
    <p className="signal-tv">{t.tv} · <a href="https://tv.patefona.com/tv/live.m3u8">{I18N[lang].studioFeedTv}</a> · 960×720</p>
  </section>;
}
