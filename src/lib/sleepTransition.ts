import { BG_PRESETS } from "../../app/site/js/background-eq.js";

export const SLEEP_SOFTEN_MS = 5 * 60_000;
export const SLEEP_FADE_MS = 60_000;
export const SLEEP_RESTORE_MS = 2_000;
const SILENCE_MS = 250;
const FLOOR_GAIN = 0.001;
export type SleepTransitionMode = "soften" | "fade" | "pause";
const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** Session attenuation only: never a saved volume, mute, or tone preference. */
export function sleepEnvelopeAt(deadline: number | null, now = Date.now()) {
  if (deadline === null) return { softness: 0, gain: 1 };
  const left = deadline - now;
  const softness = clamp(1 - left / SLEEP_SOFTEN_MS);
  const gain = left <= SILENCE_MS ? FLOOR_GAIN * clamp(left / SILENCE_MS)
    : 10 ** (-3 * clamp((SLEEP_FADE_MS - left) / (SLEEP_FADE_MS - SILENCE_MS)));
  return { softness, gain };
}

function hold(param: AudioParam, at: number) {
  if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(at);
  else {
    const value = param.value;
    param.cancelScheduledValues(at);
    param.setValueAtTime(value, at);
  }
}

/** A neutral layer after the chosen tone/room effect; no new sound or reverb. */
export class SleepTransitionGraph {
  readonly presence: BiquadFilterNode;
  readonly shelf: BiquadFilterNode;
  readonly input: BiquadFilterNode;
  readonly output: GainNode;
  private deadline: number | null;

  constructor(private readonly context: BaseAudioContext, deadline: number | null = null) {
    this.deadline = deadline;
    this.presence = context.createBiquadFilter();
    this.presence.type = "peaking";
    this.presence.frequency.value = 3000;
    this.presence.Q.value = 1;
    this.presence.gain.value = 0;
    this.shelf = context.createBiquadFilter();
    this.shelf.type = "highshelf";
    this.shelf.frequency.value = BG_PRESETS.room.shelfHz;
    this.shelf.gain.value = 0;
    this.input = this.presence;
    this.output = context.createGain();
    this.output.gain.value = 1;
    this.presence.connect(this.shelf);
    this.shelf.connect(this.output);
    context.addEventListener?.("statechange", this.onStateChange);
    // A receiver started late in a session begins at that session's actual level.
    if (deadline !== null) this.schedule(0);
  }

  private onStateChange = () => {
    if (this.context.state === "running") this.refresh();
  };

  setDeadline(deadline: number | null) {
    if (deadline !== null && !Number.isFinite(deadline)) return;
    if (deadline === this.deadline) return;
    this.deadline = deadline;
    this.schedule(SLEEP_RESTORE_MS / 1000);
  }

  /** Reconcile a suspended audio clock with the unchanged wall-clock deadline. */
  refresh() {
    if (this.deadline !== null) this.schedule(0.1);
  }

  private schedule(settleSeconds: number) {
    const at = this.context.currentTime;
    const params = [this.presence.gain, this.shelf.gain, this.output.gain];
    params.forEach(param => hold(param, at));
    if (this.deadline === null) {
      this.presence.gain.linearRampToValueAtTime(0, at + settleSeconds);
      this.shelf.gain.linearRampToValueAtTime(0, at + settleSeconds);
      this.output.gain.linearRampToValueAtTime(1, at + settleSeconds);
      return;
    }
    const now = Date.now();
    const left = Math.max(0, (this.deadline - now) / 1000);
    const end = at + left;
    const settle = Math.min(settleSeconds, left);
    const anchor = at + settle;
    const { softness, gain } = sleepEnvelopeAt(this.deadline, now + settle * 1000);
    const targets = [BG_PRESETS.room.presenceDb * softness, BG_PRESETS.room.shelfDb * softness, gain];
    params.forEach((param, index) => {
      if (settle > 0) param.linearRampToValueAtTime(targets[index], anchor);
      else param.setValueAtTime(targets[index], anchor);
    });
    if (end <= anchor) return;
    const soften = end - SLEEP_SOFTEN_MS / 1000;
    if (soften > anchor) {
      this.presence.gain.setValueAtTime(0, soften);
      this.shelf.gain.setValueAtTime(0, soften);
    }
    this.presence.gain.linearRampToValueAtTime(BG_PRESETS.room.presenceDb, end);
    this.shelf.gain.linearRampToValueAtTime(BG_PRESETS.room.shelfDb, end);
    const fade = end - SLEEP_FADE_MS / 1000;
    if (fade > anchor) this.output.gain.setValueAtTime(1, fade);
    const floor = end - SILENCE_MS / 1000;
    if (floor > anchor) this.output.gain.exponentialRampToValueAtTime(FLOOR_GAIN, floor);
    this.output.gain.linearRampToValueAtTime(0, end);
  }

  dispose() {
    this.context.removeEventListener?.("statechange", this.onStateChange);
    this.presence.disconnect();
    this.shelf.disconnect();
    this.output.disconnect();
  }
}
