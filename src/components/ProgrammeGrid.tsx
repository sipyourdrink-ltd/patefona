import React from "react";
import { motion } from "framer-motion";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { useNowPlaying } from "../lib/useNowPlaying";

export function ProgrammeGrid({ prefs }: { prefs: Prefs }) {
  const { schedule } = useNowPlaying(prefs.channel);
  const s = t(prefs.lang);

  return (
    <section className="next">
      <h2 className="section-title">Radio programme grid</h2>
      <div className="next__list">
        {(schedule || []).map((slot, i) => (
          <motion.div
            key={i}
            className={i === 0 ? "next__item next__item--active" : "next__item"}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.04, duration: 0.16 }}
          >
            <span className="next__time">{slot.time || "—"}</span>
            <div>
              <div className="next__music">{slot.program || slot.title || "—"}</div>
              {slot.artist && <span className="next__book">{slot.artist}</span>}
            </div>
          </motion.div>
        ))}
        {(!schedule || schedule.length === 0) && (
          <div className="next__item next__item--lost">
            <span className="next__time">—</span>
            <div className="next__music">{s.nextUp}</div>
          </div>
        )}
      </div>
    </section>
  );
}
