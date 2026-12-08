import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as Slider from "@radix-ui/react-slider";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";
import { useNowPlaying } from "../lib/useNowPlaying";

export function PlayerSet({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const { now, schedule } = useNowPlaying(prefs.channel);
  const [volume, setVolume] = useState([80]);
  const [isRearFlipped, setRearFlipped] = useState(false);

  return (
    <motion.section
      className="set"
      data-side={isRearFlipped ? "rear" : "front"}
      data-channel={prefs.channel}
      initial={false}
      animate={{ rotateY: isRearFlipped ? 180 : 0 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      style={{ transformStyle: "preserve-3d" }}
    >
      <div className="set__body">
        <div className="set__screen">
          <div className="set__tube">
            <div className="player" id="yt" />
            <div className="screen-card" id="screenCard">
              <div className="ident">
                <div className="ident__disc" />
                <div className="ident__plate">
                  <div className="ident__tag">Patefona · Broadcast</div>
                  <div className="ident__line">{now?.title || "—"}</div>
                  <div className="ident__sub">{now?.artist || ""}</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="set__meters">
          <div className="scope">
            <div className="scope__glass">
              <canvas id="scopeCanvas" />
            </div>
            <div className="ctl__label">Oscillograph</div>
          </div>
          <div className="galvo">
            <div className="galvo__face">
              <div className="galvo__needle" />
              <div className="galvo__pivot" />
            </div>
            <div className="ctl__label">Modulation</div>
          </div>
        </div>

        <div className="set__deck">
          <div className="ctl">
            <div className="ctl__label">{s.tone}</div>
            <div className="lamp__opts" role="radiogroup">
              <button type="button" role="radio" aria-checked="false">Clean</button>
              <button type="button" role="radio" aria-checked="true">Valve</button>
              <button type="button" role="radio" aria-checked="false">AM 1926</button>
            </div>
          </div>
          <div className="ctl">
            <div className="ctl__label">{s.background}</div>
            <div className="bg__opts" role="radiogroup">
              <button type="button" role="radio" aria-checked="true">Off</button>
              <button type="button" role="radio" aria-checked="false">My room</button>
              <button type="button" role="radio" aria-checked="false">Living room</button>
              <button type="button" role="radio" aria-checked="false">Cafe</button>
            </div>
          </div>
          <div className="ctl ctl--volume">
            <div className="ctl__label">{s.volume}</div>
            <Slider.Root
              className="slider__track"
              value={volume}
              onValueChange={setVolume}
              max={100}
              step={1}
            >
              <Slider.Track className="slider__track">
                <Slider.Range className="slider__fill" />
              </Slider.Track>
              <Slider.Thumb className="slider__thumb" aria-label={s.volume} />
            </Slider.Root>
            <span className="vol-readout">{volume[0]}%</span>
          </div>
        </div>

        <div className="dialrow">
          <div className="nameplate">
            <span className="pilot" />
            Patefona
          </div>
          <div className="dial">
            {(schedule || []).slice(0, 5).map((slot: any, i: number) => (
              <div key={i} className="dial__mark" style={{ left: `${i * 22 + 8}%` }}>
                <i>{slot.program || ""}</i>
                <b>{slot.time || ""}</b>
              </div>
            ))}
            <div className="dial__ptr" style={{ left: "50%" }} />
          </div>
        </div>

        <div className="set__caption">
          <div className="set__track">
            <b>{now?.title || "—"}</b> · {now?.artist || ""}
          </div>
          <button
            type="button"
            className="rack-flip"
            aria-pressed={isRearFlipped}
            onClick={() => setRearFlipped((v) => !v)}
          >
            {s.rearPanel} <kbd className="rack-flip__kbd">Tab</kbd>
          </button>
        </div>
      </div>

      <AnimatePresence>
        {isRearFlipped && (
          <motion.div
            className="set__rear"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{ transform: "rotateY(180deg)" }}
          >
            <div className="rear-chassis">
              <div className="rear-chassis__top">
                <div className="rear-chassis__plate">Patefona · Service panel</div>
              </div>
              <div className="rear-chassis__deck">
                <div className="rear-patch">
                  <div className="rear-patch__label">Channel</div>
                  <div className="rear-patch__btns">
                    <button type="button" className="rear-jack-btn" aria-checked={prefs.channel === "radio"} onClick={() => prefs.setChannel("radio")}>
                      <span className="rear-jack-btn__dot" /> Radio
                    </button>
                    <button type="button" className="rear-jack-btn" aria-checked={prefs.channel === "tv1948"} onClick={() => prefs.setChannel("tv1948")}>
                      <span className="rear-jack-btn__dot" /> TV 1948
                    </button>
                    <button type="button" className="rear-jack-btn" aria-checked={prefs.channel === "kids"} onClick={() => prefs.setChannel("kids")}>
                      <span className="rear-jack-btn__dot" /> Kids 0+
                    </button>
                  </div>
                </div>
              </div>
              <div className="rear-chassis__bot">
                <div className="rear-stamp">
                  <span className="rear-stamp__org">Quality control</span>
                  <span className="rear-stamp__ok">OK</span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
