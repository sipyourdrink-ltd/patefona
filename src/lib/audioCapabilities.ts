// iPadOS can report the desktop platform. Third-party iOS browsers may
// identify the device in only one of platform or userAgent.
export function usesSystemVolume() {
  const { userAgent, platform, maxTouchPoints } = navigator;
  return /iP(hone|ad|od)/i.test(userAgent + " " + platform) ||
    (platform === "MacIntel" && maxTouchPoints > 1);
}

export function prefersNativeAudio() {
  const { userAgent } = navigator;
  return usesSystemVolume() || (/Safari/i.test(userAgent) &&
    !/chrome|chromium|crios|fxios|fxa|edg|opr|opios|vivaldi|brave|duckduckgo|yandex|samsungbrowser|ucbrowser|android/i.test(userAgent));
}

// Mute is independent of whether the OS allows programmatic volume.
export function applyMediaLevel(media: HTMLMediaElement, level: number, muted: boolean) {
  media.muted = muted || level === 0;
  if (!usesSystemVolume()) media.volume = level;
}
