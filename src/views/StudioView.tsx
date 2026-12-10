import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { StudioTestBench } from "../components/StudioTestBench";
import { CLOCKWHEEL_24H, REPO_URL, verifyRunReceiptPayload } from "../../app/site/js/studio.js";
import { stationDayparts, utcClock } from "../lib/stationClock";
import { cn } from "../lib/cn";
import { I18N, PROGRAMS } from "../lib/i18n-full.js";
import { resolveBroadcastReceiptLinks } from "../lib/receiptLinks.js";
import type { Lang, Prefs } from "../lib/usePreferences";

type Copy = (typeof I18N)[Lang];

const KEYS_PATH = "/.well-known/bernstein-keys.json";
const RECEIPT_INDEX = "/data/schedule/receipts/latest.json?probe=1";
const MCP_GUIDE = "https://patefona.com/SKILL.md";

const CLOCK_SLOTS = {
  standard: ["station_id", "music", "music", "sweeper", "music", "music", "liner", "music", "music"],
  talky: ["station_id", "music", "liner", "music", "music", "sweeper", "music"],
  night: ["station_id", "music", "music", "music", "sweeper", "music", "music"],
};

const FEEDS = [
  { key: "eu", label: "studioFeedEu" },
  { key: "world", label: "studioFeedWorld" },
  { key: "kids", label: "studioFeedKids" },
] as const;

function issueUrl(template: string) {
  return `${REPO_URL}/issues/new?template=${template}`;
}

function ExternalButton({ href, primary, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <a className={cn("btn", primary ? "btn--primary" : "btn--ghost")} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function programName(program: string, lang: Lang) {
  return PROGRAMS[program as keyof typeof PROGRAMS]?.[lang === "ru" ? 0 : 1] ?? program;
}

function polarPoint(radius: number, degrees: number) {
  const angle = (degrees - 90) * Math.PI / 180;
  return { x: 140 + radius * Math.cos(angle), y: 140 + radius * Math.sin(angle) };
}

function wedgePath(start: number, end: number) {
  const inner = 52;
  const outer = 116;
  const point = (radius: number, degrees: number) => {
    const { x, y } = polarPoint(radius, degrees);
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  };
  return [
    `M ${point(outer, start)}`,
    `A ${outer} ${outer} 0 0 1 ${point(outer, end)}`,
    `L ${point(inner, end)}`,
    `A ${inner} ${inner} 0 0 0 ${point(inner, start)}`,
    "Z",
  ].join(" ");
}

function Clockwheel({ lang, t }: { lang: Lang; t: Copy }) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  const slots = stationDayparts(now).map(({ start, end, program }, idx) => {
    // The weekend Shelf overrides three clock sectors in the station grid.
    const source = CLOCKWHEEL_24H.find((slot) => slot.prog === program)
      ?? { clock: "standard", lufs: "-17.0 LUFS", line: 410 };
    return { ...source, idx, start, end, from: utcClock(start), to: utcClock(end), prog: program };
  });
  const live = slots.findIndex((slot) => slot.start <= now && now < slot.end);
  const [selectedStart, setSelectedStart] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setNow(Date.now() / 1000);
    const timer = window.setInterval(update, 15_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);

  const slot = slots.find((item) => item.start === selectedStart) ?? slots[live];
  if (!slot) return null;
  const selected = slot.idx;
  const title = programName(slot.prog, lang);
  const pattern = CLOCK_SLOTS[slot.clock as keyof typeof CLOCK_SLOTS] ?? CLOCK_SLOTS.standard;
  const suggestion = `${issueUrl("clock.yml")}&title=${encodeURIComponent(`[Clock] ${slot.from}–${slot.to} UTC ${title}`)}`;

  return (
    <section className="prose__sec" aria-labelledby="h-studio-wheel">
      <h2 className="prose__h2" id="h-studio-wheel">{t.studioWheelTitle}</h2>
      <p className="prose__p">{t.studioWheelDesc}</p>
      <div className="studio-wheel-grid">
        <div className="studio-wheel-box">
          <svg className="studio-wheel" viewBox="0 0 280 280" role="img" aria-label={t.studioWheelAria}>
            <circle cx="140" cy="140" r="134" fill="none" stroke="currentColor" strokeOpacity="0.16" />
            {slots.map(({ idx, from, start: instant }) => {
              const start = new Date(instant * 1000).getUTCHours() * 15;
              const tick = polarPoint(127, start);
              const label = polarPoint(86, start + 15);
              return (
                <g
                  key={idx}
                  className={cn("cw-slice", idx === selected && "is-selected", idx === live && "is-live")}
                  data-cw-idx={idx}
                  onClick={() => setSelectedStart(instant)}
                >
                  <path d={wedgePath(start + 0.8, start + 29.2)} />
                  <text className="cw-slice__hr" x={tick.x} y={tick.y + 3} textAnchor="middle">{from.slice(0, 2)}</text>
                  <text className="cw-slice__code" x={label.x} y={label.y + 3} textAnchor="middle">{idx + 1}</text>
                </g>
              );
            })}
            <circle className="studio-wheel__hub" cx="140" cy="140" r="49" />
            <text className="studio-wheel__tz" x="140" y="134" textAnchor="middle">{t.studioWheelCenterTz}</text>
            <text className="studio-wheel__win" x="140" y="152" textAnchor="middle">{slot.from}–{slot.to}</text>
          </svg>
        </div>

        <div className="studio-wheel-side">
          <div className="cw-detail" id="studioClockDetail">
            <p className="eyebrow">{slot.from}–{slot.to} UTC · {t.studioClockTypeLabel}: <code>{slot.clock}</code> · {slot.lufs}</p>
            <h3 className="stream-card__title">{title}</h3>
            <p className="stream-card__note">{t.studioClockPatternNote}</p>
            <ol className="cw-steps" aria-label={t.studioClockPatternAria}>
              {pattern.map((step, index) => <li className="cw-step" key={index}><code>{step}</code></li>)}
            </ol>
            <div className="stream-card__btns">
              <ExternalButton href={`${REPO_URL}/blob/main/app/radio/station.json#L${slot.line}`}>
                {t.studioOpenStationJson}
              </ExternalButton>
              <ExternalButton href={suggestion}>{t.studioDoorClockBtn}</ExternalButton>
            </div>
          </div>
          <div className="studio-wheel-chips" role="group" aria-label={`${t.studioWheelChipsAria} · UTC`}>
            {slots.map(({ idx, start, from, prog }) => (
              <button
                key={idx}
                type="button"
                className={cn("btn btn--ghost cw-chip", idx === live && "is-live")}
                data-cw-btn={idx}
                aria-pressed={idx === selected}
                aria-current={idx === live ? "time" : undefined}
                onClick={() => setSelectedStart(start)}
              >
                <span className="mono">{from}</span> <span>{programName(prog, lang)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

type FeedRow = {
  feed: (typeof FEEDS)[number];
  metadata: { title: string; hash: string } | null;
};

function LiveFeeds({ t }: { t: Copy }) {
  const [refresh, setRefresh] = useState(0);
  const [rows, setRows] = useState<FeedRow[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all(FEEDS.map(async (feed): Promise<FeedRow> => {
      try {
        const response = await fetch(`/nowplaying-${feed.key}.json`, {
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          signal,
        });
        if (!response.ok) return { feed, metadata: null };
        const data = await response.json();
        return { feed, metadata: { title: String(data.title || data.ref || "—"), hash: String(data.h || "").slice(0, 10) } };
      } catch {
        return { feed, metadata: null };
      }
    })).then((results) => {
      if (!signal.aborted) setRows(results);
    });
    return () => controller.abort();
  }, [refresh]);

  return (
    <section className="prose__sec" aria-labelledby="h-studio-live">
      <div className="studio-sec-head">
        <h2 className="prose__h2" id="h-studio-live">{t.studioLiveTitle}</h2>
        <button
          type="button"
          className="btn btn--ghost"
          disabled={rows === null}
          onClick={() => {
            setRows(null);
            setRefresh((previous) => previous + 1);
          }}
        >
          {t.studioRefreshBtn}
        </button>
      </div>
      <p className="prose__p">{t.studioLiveDesc}</p>
      <div className="studio-feeds" aria-live="polite">
        {rows === null ? <p className="meta">{t.studioProbingFeeds}</p> : (
          <dl className="cost-ledger studio-feed-list">
            {rows.map(({ feed, metadata }) => (
              <div key={feed.key}>
                <dt>
                  <strong>{t[feed.label]}</strong> · <code>/radio-{feed.key}.mp3 · /radio-{feed.key}-warm.mp3</code>
                  <br /><span className="meta">{metadata?.title ?? t.studioFeedPreviewNote}</span>
                </dt>
                <dd>
                  {metadata ? (
                    <><span className="studio-ok">{t.studioFeedOnline}</span>{metadata.hash && <> · <code>#{metadata.hash}</code></>}</>
                  ) : <span className="meta">{t.studioFeedStandby}</span>}
                </dd>
              </div>
            ))}
            <div>
              <dt><strong>{t.studioFeedTv}</strong> · <code>tv.patefona.com/tv/live.m3u8</code></dt>
              <dd><code>640×480 · KVN-49</code></dd>
            </div>
          </dl>
        )}
      </div>
    </section>
  );
}

type Verification =
  | { status: "idle" | "pending" | "unavailable" }
  | { status: "failure"; reason: string }
  | { status: "success"; details: string };

function ReceiptVerifier({ t }: { t: Copy }) {
  const [verification, setVerification] = useState<Verification>({ status: "idle" });
  const [receiptLink, setReceiptLink] = useState("");

  async function verify() {
    setVerification({ status: "pending" });
    setReceiptLink("");
    try {
      const options = { cache: "no-store", redirect: "error" } as const;
      const [keysResponse, indexResponse] = await Promise.all([
        fetch(KEYS_PATH, options),
        fetch(RECEIPT_INDEX, options),
      ]);
      if (!keysResponse.ok || !indexResponse.ok || indexResponse.status === 204) {
        setVerification({ status: "unavailable" });
        return;
      }

      const [jwks, index] = await Promise.all([keysResponse.json(), indexResponse.json()]);
      const links = resolveBroadcastReceiptLinks(index, "eu");
      if (!links.ok || !links.receiptFetchPath.startsWith("/data/schedule/receipts/")) {
        setVerification({ status: "unavailable" });
        return;
      }
      setReceiptLink(links.href);

      const response = await fetch(links.receiptFetchPath, options);
      if (!response.ok) {
        setVerification({ status: "unavailable" });
        return;
      }

      const result = await verifyRunReceiptPayload(await response.json(), jwks);
      if (result.ok && result.subjectSha256) {
        setVerification({
          status: "success",
          details: `run_id=${result.runId} · kid=${result.keyId} · journal=${result.journalEvents} · spine=${result.spineEntries} · sha256=${result.subjectSha256.slice(0, 16)}…`,
        });
      } else {
        setVerification({ status: "failure", reason: result.reason ?? "" });
      }
    } catch {
      setVerification({ status: "unavailable" });
    }
  }

  return (
    <section className="stream-card studio-proof-card" aria-labelledby="h-studio-receipt">
      <div className="stream-card__head">
        <div>
          <p className="eyebrow">{t.studioReceiptEyebrow}</p>
          <h2 className="stream-card__title" id="h-studio-receipt">{t.studioReceiptTitle}</h2>
        </div>
        <span className="licence-badge">Ed25519 · DSSE</span>
      </div>
      <p className="stream-card__note">{t.studioReceiptDesc}</p>
      <div className="stream-card__btns">
        <button type="button" className="btn btn--primary" disabled={verification.status === "pending"} onClick={verify}>
          {t.studioVerifyBtn}
        </button>
        <ExternalButton href={KEYS_PATH}><code>bernstein-keys.json</code></ExternalButton>
        {receiptLink && <ExternalButton href={receiptLink}><code>run-receipt/v1</code></ExternalButton>}
      </div>
      <div
        className={cn(
          verification.status !== "idle" && "studio-verify-out",
          verification.status === "success" && "is-success",
          verification.status === "failure" && "is-error",
          verification.status === "unavailable" && "is-info",
        )}
        role="status"
        aria-live="polite"
      >
        {verification.status === "pending" && t.studioVerifying}
        {verification.status === "unavailable" && t.studioVerifyUnavailable}
        {verification.status === "failure" && <>{t.studioVerifyFail}{verification.reason && `: ${verification.reason}`}</>}
        {verification.status === "success" && <><strong>{t.studioVerifyPass}</strong><br /><code>{verification.details}</code></>}
      </div>
    </section>
  );
}

export function StudioView({ prefs }: { prefs: Prefs }) {
  const { lang } = prefs;
  const t = I18N[lang];
  const formatNumber = new Intl.NumberFormat(lang === "ru" ? "ru-RU" : "en-US");
  const [copyStatus, setCopyStatus] = useState<{ lang: Lang; ok: boolean } | null>(null);

  useEffect(() => {
    if (!copyStatus) return;
    const timer = window.setTimeout(() => setCopyStatus(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(t.studioAiPromptText);
      setCopyStatus({ lang, ok: true });
    } catch {
      setCopyStatus({ lang, ok: false });
    }
  }

  const doors = [
    { template: "scene.yml", title: t.studioDoorSceneTitle, description: t.studioDoorSceneDesc, cta: t.studioDoorSceneBtn },
    { template: "record-78.yml", title: t.studioDoor78Title, description: t.studioDoor78Desc, cta: t.studioDoor78Btn },
    { template: "clock.yml", title: t.studioDoorClockTitle, description: t.studioDoorClockDesc, cta: t.studioDoorClockBtn },
    { template: "voice-id.yml", title: t.studioDoorVoiceTitle, description: t.studioDoorVoiceDesc, cta: t.studioDoorVoiceBtn },
  ];
  const copied = copyStatus?.lang === lang && copyStatus.ok;

  return (
    <article className="prose studio-page">
      <Link className="more" to="/air">{t.tabAir}</Link>
      <p className="eyebrow">{t.studioEyebrow}</p>
      <h1 className="prose__h1" id="h-studio">{t.studioTitle}</h1>
      <p className="prose__lead">{t.studioLead}</p>
      <div className="prose__stats" role="list">
        <div className="stat-cell" role="listitem"><b>Apache-2.0</b><span>{t.studioStatEngine}</span></div>
        <div className="stat-cell" role="listitem"><b>6 + HLS</b><span>{t.studioStatMounts}</span></div>
        <div className="stat-cell" role="listitem"><b>{formatNumber.format(2017)}</b><span>{t.studioStatCc0}</span></div>
        <div className="stat-cell" role="listitem"><b>{formatNumber.format(720)}</b><span>{t.studioStatScenes}</span></div>
      </div>

      <LiveFeeds t={t} />
      <StudioTestBench lang={lang} />
      <Clockwheel lang={lang} t={t} />
      <ReceiptVerifier t={t} />

      <section className="prose-card studio-pdd-card" aria-labelledby="h-studio-pdd">
        <p className="eyebrow">{t.studioPddEyebrow}</p>
        <h2 className="prose__h2" id="h-studio-pdd">{t.studioPddTitle}</h2>
        <p className="prose__p">{t.studioPddDesc}</p>
        <div className="stream-card__btns">
          <ExternalButton href={issueUrl("scene.yml")} primary>{t.studioPddBtn}</ExternalButton>
          <ExternalButton href={`${REPO_URL}/blob/main/docs/public-domain-day-2027.md`}>{t.studioPddGuideBtn}</ExternalButton>
        </div>
      </section>

      <section className="prose__sec" id="contribute" aria-labelledby="h-studio-doors">
        <h2 className="prose__h2" id="h-studio-doors">{t.studioDoorsTitle}</h2>
        <p className="prose__p">{t.studioDoorsDesc}</p>
        <div className="studio-doors-grid">
          {doors.map((door) => (
            <article className="stream-card studio-door" key={door.template}>
              <div className="stream-card__head">
                <h3 className="stream-card__title">{door.title}</h3>
                <span className="licence-badge"><code>{door.template}</code></span>
              </div>
              <p className="stream-card__note">{door.description}</p>
              <div className="stream-card__btns">
                <ExternalButton href={issueUrl(door.template)}>{door.cta}</ExternalButton>
              </div>
            </article>
          ))}
        </div>

        <div className="stream-card studio-ai-card">
          <div className="stream-card__head">
            <div>
              <h3 className="stream-card__title">{t.studioAiTitle}</h3>
              <p className="stream-card__note">{t.studioAiDesc}</p>
            </div>
            <span className="licence-badge">MCP · Read-Only</span>
          </div>
          <pre className="code-block">{t.studioAiPromptText}</pre>
          <div className="stream-card__btns">
            <button type="button" className="btn btn--primary" onClick={copyPrompt}>{t.studioAiCopyBtn}</button>
            <ExternalButton href={MCP_GUIDE}>{t.navMcp}</ExternalButton>
            <ExternalButton href={`${REPO_URL}/issues`}>{t.studioDesksBtn}</ExternalButton>
            <span role="status">
              {copied && t.copiedUrl}
              {copyStatus?.lang === lang && !copyStatus.ok && (lang === "ru" ? "Не удалось скопировать промпт." : "Could not copy the prompt.")}
            </span>
          </div>
        </div>
      </section>

      <section className="prose__sec" aria-labelledby="h-studio-craft">
        <h2 className="prose__h2" id="h-studio-craft">{t.studioCraftTitle}</h2>
        <p className="prose__p">{t.studioCraftDesc}</p>
        <div className="studio-table-wrap">
          <table className="studio-table">
            <thead>
              <tr>
                <th scope="col">{t.studioCraftCol1}</th>
                <th scope="col">{t.studioCraftCol2}</th>
                <th scope="col">{t.studioCraftCol3}</th>
              </tr>
            </thead>
            <tbody>
              {t.studioCraftRows.map(([craft, artifact, description]) => (
                <tr key={artifact}>
                  <td><strong>{craft}</strong></td>
                  <td><code>{artifact}</code></td>
                  <td>{description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="prose__sec" aria-labelledby="h-studio-open">
        <h2 className="prose__h2" id="h-studio-open">{t.studioOpenTitle}</h2>
        <dl className="cost-ledger">
          <div>
            <dt><a href={REPO_URL} target="_blank" rel="noopener noreferrer"><code>sipyourdrink-ltd/patefona</code></a> — {t.studioOpenRepoDesc}</dt>
            <dd>Apache-2.0</dd>
          </div>
          <div>
            <dt><a href={KEYS_PATH} target="_blank" rel="noopener noreferrer"><code>{KEYS_PATH}</code></a> — {t.studioOpenJwksDesc}</dt>
            <dd>Ed25519 JWKS</dd>
          </div>
          <div>
            <dt>
              <a href={MCP_GUIDE} target="_blank" rel="noopener noreferrer">{t.navMcp}</a>
              {" · "}<a href="/SKILL.md" target="_blank" rel="noopener noreferrer"><code>/SKILL.md</code></a>
              {" · "}<a href="/llms.txt" target="_blank" rel="noopener noreferrer"><code>/llms.txt</code></a>
            </dt>
            <dd>Read-only MCP</dd>
          </div>
          <div>
            <dt>
              <Link to="/credits">{t.navCredits}</Link>
              {" · "}<a href="/data/book-music-cc0.json" download="patefona-book-music-cc0.json"><code>book-music-cc0.json</code></a>
            </dt>
            <dd>CC0-1.0 metadata</dd>
          </div>
        </dl>
      </section>
    </article>
  );
}
