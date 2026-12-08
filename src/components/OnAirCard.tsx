import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as Popover from "@radix-ui/react-popover";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";
import { useNowPlaying } from "../lib/useNowPlaying";

export function OnAirCard({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const { now } = useNowPlaying(prefs.channel);
  const [reportOpen, setReportOpen] = useState(false);

  return (
    <motion.section
      className="onair onair--card"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24 }}
    >
      <div className="onair__head">
        <div className="eyebrow">
          {s.onAirNow} {now?.time && `· ${now.time}`}
        </div>
        <span className={cn("stamp", now ? "stamp--live" : "stamp--paused")}>
          {now ? s.scheduled : "—"}
        </span>
      </div>

      <h1 className="onair__program">{now?.programme || "—"}</h1>

      <div className="onair__actions">
        <button type="button" className="btn btn--primary btn--xl">
          ▶ {s.tuneIn}
        </button>
        <div className="seg seg--lg" role="radiogroup" aria-label="Channel">
          <button type="button" role="radio" aria-checked={prefs.channel === "tv"} onClick={() => prefs.setChannel("tv")}>Empty-V</button>
          <button type="button" role="radio" aria-checked={prefs.channel === "tv1948"} onClick={() => prefs.setChannel("tv1948")}>1948</button>
          <button type="button" role="radio" aria-checked={prefs.channel === "radio"} onClick={() => prefs.setChannel("radio")}>Radio</button>
          <button type="button" role="radio" aria-checked={prefs.channel === "kids"} onClick={() => prefs.setChannel("kids")}>Kids 0+</button>
        </div>
      </div>

      <div className="onair__now">
        <div className="meta">{s.playing} · Radio · 13+</div>
        <div className="onair__music">{now?.title || "—"}</div>
        <div className="performer">{now?.artist || ""}</div>
        {now?.licence && (
          <div className="licence">
            <span className="licence-badge">{now.licence}</span>{" "}
            <a href="/credits">{s.credits}</a>
          </div>
        )}
      </div>

      <div className="onair__tools">
        <Popover.Root open={reportOpen} onOpenChange={setReportOpen}>
          <Popover.Trigger asChild>
            <button type="button" className="report-trigger" aria-expanded={reportOpen}>
              <FlagIcon /> {s.somethingWrong}
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="report-pop" sideOffset={6}>
              <div className="report-pop__head">
                <div className="report-pop__lead">Report a problem with this broadcast</div>
                <Popover.Close className="icon-btn report-pop__close" aria-label="Close">×</Popover.Close>
              </div>
              <div className="report-pop__chips">
                <button type="button" className="chip">Wrong track</button>
                <button type="button" className="chip">No audio</button>
                <button type="button" className="chip">Metadata</button>
              </div>
              <Popover.Arrow />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </motion.section>
  );
}

function FlagIcon() {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" y1="22" x2="4" y2="15" />
    </svg>
  );
}
