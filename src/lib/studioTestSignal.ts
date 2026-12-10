export type TestKey = "line" | "cue" | "call";
type Pulse = { at: number; length: number };

function callSignPulses(): Pulse[] {
  const unit = 0.16;
  const pulses: Pulse[] = [];
  let at = 0;
  for (const letter of [".--.", "..-."]) {
    for (const mark of letter) {
      const length = (mark === "." ? 1 : 3) * unit;
      pulses.push({ at, length });
      at += length + unit;
    }
    at += 2 * unit;
  }
  return pulses;
}

export const TEST_SIGNALS: Record<TestKey, { hz: number; pulses: Pulse[] }> = {
  line: { hz: 1000, pulses: [{ at: 0, length: 1.2 }] },
  cue: { hz: 880, pulses: [0, 0.4, 0.8].map((at) => ({ at, length: 0.14 })) },
  call: { hz: 650, pulses: callSignPulses() },
};

export function signalLength(key: TestKey) {
  const last = TEST_SIGNALS[key].pulses.at(-1)!;
  return last.at + last.length;
}

export function vibrationPattern(key: TestKey) {
  const pattern: number[] = [];
  let end = 0;
  for (const pulse of TEST_SIGNALS[key].pulses) {
    const start = Math.round(pulse.at * 1000);
    const touch = pulse.length > 0.3 ? 40 : 20;
    if (pattern.length) pattern.push(start - end);
    pattern.push(touch);
    end = start + touch;
  }
  return pattern;
}

/** A short-lived, listener-local graph. Its gain is never connected to a station player. */
export function openTestAudio(key: TestKey) {
  const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) throw new Error("Web Audio unavailable");
  const context = new Audio();
  try {
    const oscillator = context.createOscillator();
    const output = context.createGain();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    const samples = new Float32Array(analyser.fftSize);
    output.channelCount = 1;
    output.channelCountMode = "explicit";
    output.gain.value = 0;
    oscillator.type = "sine";
    oscillator.frequency.value = TEST_SIGNALS[key].hz;
    oscillator.connect(output).connect(analyser).connect(context.destination);

    let stopped = false;
    let started = false;
    let disposed = false;
    let releaseTimer: number | undefined;
    function dispose() {
      if (disposed) return;
      disposed = true;
      window.clearTimeout(releaseTimer);
      oscillator.disconnect();
      output.disconnect();
      analyser.disconnect();
      if (context.state !== "closed") void context.close().catch(() => {});
    }
    oscillator.onended = dispose;
    const ready = context.resume().then(() => {
      if (stopped || context.state !== "running") throw new Error("Audio unavailable");
      const start = context.currentTime + 0.008;
      for (const pulse of TEST_SIGNALS[key].pulses) {
        const from = start + pulse.at;
        const to = from + pulse.length;
        output.gain.setValueAtTime(0, from);
        output.gain.linearRampToValueAtTime(0.08, from + 0.012);
        output.gain.setValueAtTime(0.08, to - 0.018);
        output.gain.linearRampToValueAtTime(0, to);
      }
      oscillator.start(start);
      oscillator.stop(start + signalLength(key) + 0.012);
      started = true;
    });
    return {
      ready, context, output,
      rmsDbfs() {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        return 20 * Math.log10(Math.max(0.0001, Math.sqrt(sum / samples.length)));
      },
      stop() {
        if (stopped || disposed) return;
        stopped = true;
        if (!started || context.state !== "running") { dispose(); return; }
        try {
          const now = context.currentTime;
          const param = output.gain;
          if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(now);
          else {
            const level = param.value;
            param.cancelScheduledValues(now);
            param.setValueAtTime(level, now);
          }
          param.linearRampToValueAtTime(0, now + 0.012);
          oscillator.stop(now + 0.016);
          releaseTimer = window.setTimeout(dispose, 32);
        } catch {
          dispose();
        }
      },
    };
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
}

export type TestAudio = ReturnType<typeof openTestAudio>;
