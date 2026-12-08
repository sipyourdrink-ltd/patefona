import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import * as Slider from "@radix-ui/react-slider";
import type { Prefs } from "../lib/usePreferences";
import { t } from "../lib/i18n";
import { cn } from "../lib/cn";
import { useNowPlaying } from "../lib/useNowPlaying";
import { useRadio } from "../lib/useRadio";
import { useOscillograph, useGalvoNeedle } from "../lib/useInstruments";

export function PlayerSet({ prefs }: { prefs: Prefs }) {
  const s = t(prefs.lang);
  const { now, schedule } = useNowPlaying(prefs.channel);
  const { status, volume, muted, play, pause, setVolume, toggleMute, audioRef } = useRadio(prefs.channel);
  const [isRearFlipped, setRearFlipped] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const needleRef = useRef<HTMLDivElement>(null);

  useOscillograph(audioRef, canvasRef);
  useGalvoNeedle(audioRef, needleRef);

  const isPlaying = status === "playing";

  return (
    <section className={cn("set", isRearFlipped && "is-flipping")} data-side={isRearFlipped ? "rear" : "front"} data-channel={prefs.channel}>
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
              <canvas ref={canvasRef} width={320} height={78} />
            </div>
            <div className="ctl__label">Oscillograph</div>
          </div>
          <div className="galvo">
            <div className="galvo__face">
              <div ref={needleRef} className="galvo__needle" />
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
              value={[Math.round(volume * 100)]}
              onValueChange={([v]) => setVolume(v / 100)}
              max={100}
              step={1}
            >
              <Slider.Track className="slider__track">
                <Slider.Range className="slider__fill" />
              </Slider.Track>
              <Slider.Thumb className="slider__thumb" aria-label={s.volume} />
            </Slider.Root>
            <button type="button" className="vol-readout" onClick={toggleMute} aria-pressed={muted}>
              {muted ? "M" : `${Math.round(volume * 100)}%`}
            </button>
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
            className={cn("btn", isPlaying ? "btn--ghost" : "btn--primary")}
            onClick={isPlaying ? pause : play}
            aria-busy={status === "loading"}
          >
            {isPlaying ? "⏸" : "▶"} {isPlaying ? "Pause" : s.tuneIn}
          </button>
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

      {isRearFlipped && (
        <motion.div
          className="set__rear"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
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
    </section>
  );
}
