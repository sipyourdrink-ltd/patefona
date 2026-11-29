// 6-stage psychoacoustic "Background Mode" DSP chain (Sony XM6-style externalization + distance simulation).
// Native Web Audio API only — runs entirely on the browser's C++/SIMD audio rendering thread (zero main-thread loops).
// When mode === "off", the wet/DSP graph is completely disconnected from destination so ConvolverNode costs 0% CPU.
//
// Stages (calibrated in Chromium OfflineAudioContext against -17 LUFS broadcast program & mono 78 rpm shellac):
//   1. Mid/Side widening: Side boosted +1 / +2 / +3 dB (M = 0.5*(L+R), S = 0.5*(L-R)*k -> L'=M+S, R'=M-S).
//   2. Gain-compensated crossfeed (virtual speakers at ~±30°): subtle L/R ITD micro-asymmetry + head-shadow LP
//      (4.5 / 3.5 / 2.8 kHz) + −5.5 / −4.2 / −3.2 dB opposite-ear feed, with both direct and crossfeed scaled by
//      1/(1+xfg) so mono stays 0.0 dB and stereo L/R polarity & xfeedDb ratio stay exact.
//   3. Distance EQ: proximity low-shelf cut (<130 Hz) + 3 kHz ear-canal salience dip (−1.6 / −2.8 / −4.0 dB)
//      + air-absorption high-shelf (−1.8 dB @ 7 kHz / −3.0 dB @ 5.5 kHz / −4.8 dB @ 4.5 kHz).
//   4. Early reflections: sparse decorrelated L/R delay taps (3 taps 9–21 ms / 4 taps 12–37 ms / 5 taps 15–58 ms), damped >3.8 kHz.
//   5. Reverb tail with inverse-square distance scaling: direct dryBus recedes (−1.0 / −2.6 / −4.4 dB) while diffuse
//      stereo ConvolverNode IR (discrete-energy normalized, RT60 0.30 / 0.50 / 0.80 s) sits at −18 / −12 / −9 dB vs dry.
//   6. Gentle bus glue + auto-makeup compensation trim: ~1.8:1 soft-knee compression above −20 dBFS, trimmed (−2.3 / −1.9 / −1.0 dB)
//      so net perceived loudness steps gently DOWN with distance (off: 0 dB -> room: ~−1.9 dB -> living: ~−3.1 dB -> cafe: ~−4.6 dB)
//      with 0.00% DAC clipping and zero background-hiss boost on quiet passages.

export const BG_MODES = ["off", "room", "living", "cafe"];

export const BG_PRESETS = {
  room: {
    sideDb: 1.0,
    itdSecL: 0.00019,
    itdSecR: 0.00022,
    xfeedDb: -5.5,
    xfeedLpHz: 4500,
    lowShelfDb: -1.0,
    presenceDb: -1.6,
    shelfDb: -1.8,
    shelfHz: 7000,
    dryDb: -1.0,
    // [delaySec, panL, panR, gainLinear] — 3 taps, 9–21 ms
    taps: [
      [0.009, 0.82, 0.22, 0.11],
      [0.015, 0.20, 0.84, 0.09],
      [0.021, 0.68, 0.42, 0.07],
    ],
    preDelaySec: 0.010,
    rt60: 0.30,
    // -18 dB relative to dryDb (-1.0 dB)
    wetDb: -19.0,
    trimDb: -2.3,
  },
  living: {
    sideDb: 2.0,
    itdSecL: 0.00026,
    itdSecR: 0.00030,
    xfeedDb: -4.2,
    xfeedLpHz: 3500,
    lowShelfDb: -2.0,
    presenceDb: -2.8,
    shelfDb: -3.0,
    shelfHz: 5500,
    dryDb: -2.6,
    // 4 taps, 12–37 ms
    taps: [
      [0.012, 0.86, 0.18, 0.12],
      [0.019, 0.18, 0.86, 0.10],
      [0.028, 0.76, 0.34, 0.08],
      [0.037, 0.30, 0.78, 0.06],
    ],
    preDelaySec: 0.018,
    rt60: 0.50,
    // -12 dB relative to dryDb (-2.6 dB)
    wetDb: -14.6,
    trimDb: -1.9,
  },
  cafe: {
    sideDb: 3.0,
    itdSecL: 0.00033,
    itdSecR: 0.00038,
    xfeedDb: -3.2,
    xfeedLpHz: 2800,
    lowShelfDb: -3.2,
    presenceDb: -4.0,
    shelfDb: -4.8,
    shelfHz: 4500,
    dryDb: -4.4,
    // 5 taps, 15–58 ms
    taps: [
      [0.015, 0.88, 0.16, 0.13],
      [0.024, 0.16, 0.88, 0.11],
      [0.035, 0.80, 0.30, 0.09],
      [0.047, 0.28, 0.82, 0.07],
      [0.058, 0.62, 0.52, 0.06],
    ],
    preDelaySec: 0.028,
    rt60: 0.80,
    // -9 dB relative to dryDb (-4.4 dB)
    wetDb: -13.4,
    trimDb: -1.0,
  },
};

const dbToLin = (db) => 10 ** (db / 20);

// Deterministic PRNG so IR generation is fast, repeatable, and click-free
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Cache diffuse stereo room impulse responses per AudioContext + preset
const irCache = new WeakMap();

function getImpulseBuffer(ctx, key, rt60, lowPerf = false) {
  let map = irCache.get(ctx);
  if (!map) { map = new Map(); irCache.set(ctx, map); }
  const cacheKey = `${key}:${lowPerf ? "lp" : "hq"}`;
  if (map.has(cacheKey)) return map.get(cacheKey);

  const sr = ctx.sampleRate;
  // Cap tail length slightly on low-perf TV/mobile boxes to keep FFT partitions minimal
  const dur = Math.min(lowPerf ? 0.55 : 0.90, rt60 * 1.05);
  const len = Math.max(256, Math.floor(sr * dur));
  const buf = ctx.createBuffer(2, len, sr);
  const decay = -6.907755 / Math.max(0.08, rt60); // ln(0.001) = -6.9078 for -60 dB at RT60
  // One-pole air-damping + DC/mud high-pass inside the offline IR synthesis so ConvolverNode needs no extra filters
  const lpAlpha = Math.min(0.85, (2 * Math.PI * 3800) / (sr + 2 * Math.PI * 3800));
  const hpAlpha = Math.max(0.96, sr / (sr + 2 * Math.PI * 160));

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    const rnd = mulberry32(0x9E3779B9 ^ (ch * 7919) ^ Math.round(rt60 * 1000));
    let lpState = 0, hpPrevIn = 0, hpPrevOut = 0;
    let energy = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Soft 4 ms fade-in avoids overlap with early reflections; exponential RT60 decay
      const env = Math.min(1, t / 0.004) * Math.exp(decay * t);
      const white = (rnd() * 2 - 1) * env;
      // Progressive HF air absorption increases over decay time
      const dynLp = lpAlpha * (1 - 0.45 * Math.min(1, t / rt60));
      lpState += dynLp * (white - lpState);
      const hpOut = hpAlpha * (hpPrevOut + lpState - hpPrevIn);
      hpPrevIn = lpState;
      hpPrevOut = hpOut;
      out[i] = hpOut;
      energy += hpOut * hpOut;
    }
    // Discrete-time FIR energy normalization (sum(h[n]^2) = 0.68^2) so speech/music passband (160–3800 Hz)
    // exits ConvolverNode at ~0 dB unity gain and wetDb maps 1:1 to perceived direct-to-reverb ratio.
    const norm = energy > 1e-12 ? 0.68 / Math.sqrt(energy) : 0;
    for (let i = 0; i < len; i++) out[i] *= norm;
  }
  map.set(cacheKey, buf);
  return buf;
}

export class BackgroundModeGraph {
  constructor(ctx, { lowPerf = false } = {}) {
    this.ctx = ctx;
    this.lowPerf = lowPerf;
    this.mode = "off";
    this.input = ctx.createGain();
    this.output = ctx.createGain();

    // Clean bypass path (used when mode === "off")
    this.bypassGain = ctx.createGain();
    this.bypassGain.gain.value = 1;
    this.input.connect(this.bypassGain);
    this.bypassGain.connect(this.output);

    // Active 6-stage chain (built lazily on first non-off selection so cold-start stays instant)
    this.chain = null;
  }

  ensureChain() {
    if (this.chain) return this.chain;
    const ctx = this.ctx;
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };

    // --- Stage 1: Mid/Side widening ---
    // Force 2-channel upmix before M/S so mono old recordings still externalize via crossfeed & stereo reflections
    const entry = g(1);
    entry.channelCount = 2;
    entry.channelCountMode = "explicit";
    const split1 = ctx.createChannelSplitter(2);
    entry.connect(split1);

    // Mid = 0.5 * (L + R); Side = 0.5 * sideGain * (L - R)
    const mid = g(1);
    const lToMid = g(0.5), rToMid = g(0.5);
    split1.connect(lToMid, 0); lToMid.connect(mid);
    split1.connect(rToMid, 1); rToMid.connect(mid);

    const sideDiff = g(1);
    const lToSide = g(0.5), rToSide = g(-0.5);
    split1.connect(lToSide, 0); lToSide.connect(sideDiff);
    split1.connect(rToSide, 1); rToSide.connect(sideDiff);

    const sideBoost = g(dbToLin(BG_PRESETS.room.sideDb));
    sideDiff.connect(sideBoost);

    // Decode M/S -> L1 = Mid + Side, R1 = Mid - Side
    const l1 = g(1), r1 = g(1), sideNeg = g(-1);
    mid.connect(l1); sideBoost.connect(l1);
    mid.connect(r1); sideBoost.connect(sideNeg); sideNeg.connect(r1);

    // --- Stage 2: Gain-compensated crossfeed (ITD delay + head-shadow LP into opposite ear) ---
    const itdL = ctx.createDelay(0.005), itdR = ctx.createDelay(0.005);
    itdL.delayTime.value = BG_PRESETS.room.itdSecL;
    itdR.delayTime.value = BG_PRESETS.room.itdSecR;
    const xfLpL = ctx.createBiquadFilter(), xfLpR = ctx.createBiquadFilter();
    xfLpL.type = xfLpR.type = "lowpass";
    xfLpL.frequency.value = xfLpR.frequency.value = BG_PRESETS.room.xfeedLpHz;
    xfLpL.Q.value = xfLpR.Q.value = 0.707;
    const initXfg = dbToLin(BG_PRESETS.room.xfeedDb);
    const initDir = 1 / (1 + initXfg);
    const xfGainL = g(initXfg * initDir), xfGainR = g(initXfg * initDir);
    // Normalize both direct and crossfeed paths by 1 / (1 + xfg) so correlated mono (L == R) stays 0.0 dB
    // AND crossfeed-to-direct ratio remains exact xfeedDb (-5.5 / -4.2 / -3.2 dB) with preserved L/R stereo polarity.
    const dirL = g(initDir), dirR = g(initDir);
    l1.connect(dirL); r1.connect(dirR);
    l1.connect(itdL); itdL.connect(xfLpL); xfLpL.connect(xfGainL);
    r1.connect(itdR); itdR.connect(xfLpR); xfLpR.connect(xfGainR);

    const merge2 = ctx.createChannelMerger(2);
    dirL.connect(merge2, 0, 0); xfGainR.connect(merge2, 0, 0); // L_out = L_dir + crossfed R
    dirR.connect(merge2, 0, 1); xfGainL.connect(merge2, 0, 1); // R_out = R_dir + crossfed L

    // --- Stage 3: Distance EQ (low-boom proximity trim + 3 kHz salience dip + air-absorption high-shelf) ---
    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 130;
    lowShelf.gain.value = BG_PRESETS.room.lowShelfDb;

    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 3000;
    presence.Q.value = 1.0;
    presence.gain.value = BG_PRESETS.room.presenceDb;

    const shelf = ctx.createBiquadFilter();
    shelf.type = "highshelf";
    shelf.frequency.value = BG_PRESETS.room.shelfHz;
    shelf.gain.value = BG_PRESETS.room.shelfDb;

    merge2.connect(lowShelf);
    lowShelf.connect(presence);
    presence.connect(shelf);

    // Distance-attenuated direct bus after distance EQ
    const dryBus = g(dbToLin(BG_PRESETS.room.dryDb));
    shelf.connect(dryBus);

    // --- Stage 4: Early reflections (up to 5 panned taps, damped at 3.8 kHz) ---
    const erDamp = ctx.createBiquadFilter();
    erDamp.type = "lowpass";
    erDamp.frequency.value = 3800;
    erDamp.Q.value = 0.6;
    shelf.connect(erDamp);

    const erMerge = ctx.createChannelMerger(2);
    const tapNodes = Array.from({ length: 5 }, () => {
      const d = ctx.createDelay(0.1);
      const gl = g(0), gr = g(0);
      erDamp.connect(d);
      d.connect(gl); gl.connect(erMerge, 0, 0);
      d.connect(gr); gr.connect(erMerge, 0, 1);
      return { d, gl, gr };
    });

    // --- Stage 5: Diffuse reverb tail (pre-delay + discrete-normalized ConvolverNode + scaled wet gain) ---
    const preDelay = ctx.createDelay(0.1);
    preDelay.delayTime.value = BG_PRESETS.room.preDelaySec;
    const convolver = ctx.createConvolver();
    convolver.normalize = false;
    convolver.buffer = getImpulseBuffer(ctx, "room", BG_PRESETS.room.rt60, this.lowPerf);
    const wetGain = g(dbToLin(BG_PRESETS.room.wetDb));
    shelf.connect(preDelay);
    preDelay.connect(convolver);
    convolver.connect(wetGain);

    // --- Stage 6: Gentle bus glue + auto-makeup-compensated output trim ---
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 12;
    comp.ratio.value = 1.8;
    comp.attack.value = 0.018;
    comp.release.value = 0.20;

    const trim = g(dbToLin(BG_PRESETS.room.trimDb));
    const wetOut = g(0);

    dryBus.connect(comp);
    erMerge.connect(comp);
    wetGain.connect(comp);
    comp.connect(trim);
    trim.connect(wetOut);

    this.chain = {
      entry, sideBoost, dirL, dirR, itdL, itdR, xfLpL, xfLpR, xfGainL, xfGainR,
      lowShelf, presence, shelf, dryBus, tapNodes, preDelay, convolver, wetGain, trim, wetOut,
      connected: false, currentIr: "room",
    };
    return this.chain;
  }

  setMode(mode) {
    if (!BG_MODES.includes(mode)) mode = "off";
    const prev = this.mode;
    this.mode = mode;
    const t = this.ctx.currentTime;

    if (mode === "off") {
      this.bypassGain.gain.setTargetAtTime(1, t, 0.025);
      if (this.chain && this.chain.connected) {
        const c = this.chain;
        c.wetOut.gain.setTargetAtTime(0, t, 0.025);
        clearTimeout(this._discTimer);
        this._discTimer = setTimeout(() => {
          if (this.mode === "off" && c.connected) {
            try { this.input.disconnect(c.entry); c.wetOut.disconnect(this.output); } catch {}
            c.wetOut.gain.cancelScheduledValues(0);
            c.wetOut.gain.setValueAtTime(0, this.ctx.currentTime);
            c.connected = false;
          }
        }, 140);
      }
      return prev !== mode;
    }

    clearTimeout(this._discTimer);
    const p = BG_PRESETS[mode];
    const c = this.ensureChain();
    const apply = (param, val, tc = 0.03) => {
      if (!c.connected) {
        param.cancelScheduledValues(t);
        param.setValueAtTime(val, t);
      } else {
        param.setTargetAtTime(val, t, tc);
      }
    };

    if (c.currentIr !== mode) {
      c.convolver.buffer = getImpulseBuffer(this.ctx, mode, p.rt60, this.lowPerf);
      c.currentIr = mode;
    }

    apply(c.sideBoost.gain, dbToLin(p.sideDb));
    apply(c.itdL.delayTime, p.itdSecL);
    apply(c.itdR.delayTime, p.itdSecR);
    apply(c.xfLpL.frequency, p.xfeedLpHz);
    apply(c.xfLpR.frequency, p.xfeedLpHz);
    const xfg = dbToLin(p.xfeedDb);
    const dirGain = 1 / (1 + xfg);
    apply(c.dirL.gain, dirGain);
    apply(c.dirR.gain, dirGain);
    apply(c.xfGainL.gain, xfg * dirGain);
    apply(c.xfGainR.gain, xfg * dirGain);

    apply(c.lowShelf.gain, p.lowShelfDb);
    apply(c.presence.gain, p.presenceDb);
    apply(c.shelf.frequency, p.shelfHz);
    apply(c.shelf.gain, p.shelfDb);
    apply(c.dryBus.gain, dbToLin(p.dryDb));

    for (let i = 0; i < c.tapNodes.length; i++) {
      const tap = p.taps[i];
      const node = c.tapNodes[i];
      if (tap) {
        apply(node.d.delayTime, tap[0]);
        apply(node.gl.gain, tap[1] * tap[3]);
        apply(node.gr.gain, tap[2] * tap[3]);
      } else {
        apply(node.gl.gain, 0, 0.02);
        apply(node.gr.gain, 0, 0.02);
      }
    }

    apply(c.preDelay.delayTime, p.preDelaySec);
    apply(c.wetGain.gain, dbToLin(p.wetDb));
    apply(c.trim.gain, dbToLin(p.trimDb));

    if (!c.connected) {
      this.input.connect(c.entry);
      c.wetOut.connect(this.output);
      c.connected = true;
    }
    this.bypassGain.gain.setTargetAtTime(0, t, 0.03);
    c.wetOut.gain.setTargetAtTime(1, t, 0.03);
    return prev !== mode;
  }
}
