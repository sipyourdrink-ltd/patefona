# Live VHS picture

Open **TV 1948**, tune in, then use **VHS On / Off** below the picture. The
button works during playback and in TV mode. It defaults to Off on a fresh
page; the selected player era remains independent. For a colour picture,
use the Plain or 1998 era. The 1948 era retains its monochrome transfer.

This is an independently implemented browser effect. It does not run the
ntsc-rs native engine, require the offline preparation tool, or change the
station's broadcast files. YouTube's embedded player is untouched and has
no VHS control.

## Picture and playback

The optional WebGL layer reads decoded frames from the existing native HLS
video. It separates luma from chroma, softens and delays chroma horizontally,
then adds restrained row jitter and a small head-switch disturbance near
the bottom. The original video remains underneath. On/Off does not replace
the video, load another stream, seek, pause, or change its audio graph.

The single pass uses five texture samples per output pixel. The output is
capped at 960 pixels wide, 480 pixels high and 25 updates per second, without
HiDPI scaling. Source aspect ratio and the full film are retained. The
renderer prefers decoded-frame callbacks, avoids duplicate uploads and
stops when the document, picture, player front or route is hidden. The
decoder still handles the original stream's resolution; this is not a
promise of identical GPU cost on every device.

Reduced-motion keeps the chroma/luma treatment while disabling synthetic
jitter, head-switch movement and animated noise. The actual film continues.
The shader clock wraps so long-running streams stay within mobile shader
precision limits.

## Fallbacks and fullscreen

The canvas appears only after a successful draw. Missing WebGL, shader or
resource failure, denied cross-origin texture upload, draw errors and GPU
context loss remove it, reset the control to Off, and announce that the
original picture continues. A listener may explicitly retry. The existing
HLS hook requests anonymous CORS; a video source must allow pixel access.
No proxy or browser security override is added.

Container fullscreen includes the effect. iOS native **video** fullscreen
displays the native picture, without a canvas overlay; the effect resumes
when returning to the page. No mobile Safari hardware claim is made by the
Chromium checks.

## Verification

`src/test/liveVhs.test.ts` covers resource cleanup, frame scheduling, hidden
and offscreen suspension, reduced-motion changes, long stream clocks,
unsupported WebGL, tainted upload, GPU errors and context loss.

`e2e/tv-vhs.spec.ts` uses a decoded HLS fixture and measures composited
picture changes and chroma bleed. It verifies keyboard On/Off, restoration
of the original picture, stable video identity/source, advancing time,
unchanged volume/mute, and absence of pause/reload events. It also checks
era selection, container fullscreen, 390px TV controls, unsupported/tainted
fallback and a real lost WebGL context followed by explicit retry.
`e2e/tv-era.spec.ts` additionally guards the untouched YouTube frame.
