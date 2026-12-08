import React from "react";
import { motion } from "framer-motion";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { PlayerSet } from "../components/PlayerSet";
import { OnAirCard } from "../components/OnAirCard";
import { ProgrammeGrid } from "../components/ProgrammeGrid";
import { WhyPlaying } from "../components/WhyPlaying";

export function AirView({ prefs }: { prefs: Prefs }) {
  return (
    <div className="air">
      <div className="col col--stage">
        <PlayerSet prefs={prefs} />
        <WhyPlaying prefs={prefs} />
      </div>
      <div className="col col--info">
        <OnAirCard prefs={prefs} />
        <ProgrammeGrid prefs={prefs} />
      </div>
    </div>
  );
}
