import React from "react";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { useNowPlaying } from "../lib/useNowPlaying";

export function WhyPlaying({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const { now } = useNowPlaying(prefs.channel);

  if (!now) return null;

  return (
    <section className="why">
      <h2 className="section-title">{s.whyPlaying}</h2>
      <div className="scene__book">{now.programme || "—"}</div>
      <p className="why__note">
        Scheduled for “{now.title || "—"}” from the station's 78 rpm archive. No model picks the music.
      </p>
      <dl className="why__facts">
        {now.artist && (
          <div className="why__fact">
            <dt>Composer</dt>
            <dd>{now.artist}</dd>
          </div>
        )}
        {now.album && (
          <div className="why__fact">
            <dt>Pressing</dt>
            <dd>{now.album}</dd>
          </div>
        )}
        {now.licence && (
          <div className="why__fact">
            <dt>Licence</dt>
            <dd>{now.licence}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
