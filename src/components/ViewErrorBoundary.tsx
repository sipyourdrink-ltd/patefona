import { Component, type ErrorInfo, type ReactNode } from "react";
import { UI_STATES } from "../lib/i18n";
import type { Lang } from "../lib/usePreferences";
import { reloadPage } from "./reloadPage";

const RELOAD_FLAG = "patefona:chunk-reload";

// Old bundles keep running in tabs that outlive a deploy; their hashed chunks are gone.
const chunkFailure = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading (?:CSS )?chunk [\w-]+ failed/i;

export function isChunkLoadError(error: unknown) {
  if (!(error instanceof Error)) return false;
  return error.name === "ChunkLoadError" || chunkFailure.test(error.message);
}

// The radio reports itself through the Media Session (useRadioMediaSession).
function radioIsPlaying() {
  return typeof navigator !== "undefined" && navigator.mediaSession?.playbackState === "playing";
}

function autoReloadOnce() {
  try {
    if (sessionStorage.getItem(RELOAD_FLAG)) return;
    sessionStorage.setItem(RELOAD_FLAG, "1");
  } catch { return; }
  reloadPage();
}

interface Props { lang: Lang; resetKey: string; children: ReactNode }
interface State { failed: boolean; resetKey: string }

// Scoped around the lazy views only: the player shell, and with it the audio
// element, stays mounted when a view fails to load.
export class ViewErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> { return { failed: true }; }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("View failed to load", error, info.componentStack);
    // A reload would cut the audio, so only reload when nothing is playing.
    if (isChunkLoadError(error) && !radioIsPlaying()) autoReloadOnce();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const copy = UI_STATES[this.props.lang];
    return (
      <div className="page" role="alert">
        <p>{copy.viewFailed}</p>
        <button type="button" onClick={reloadPage}>{copy.reload}</button>
      </div>
    );
  }
}
