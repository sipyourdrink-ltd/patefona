# Third-party notices

The site's code is the station's own, except for the pieces listed here. All station HTML, CSS, JavaScript, fonts, and catalogue data are served directly from this site; when you start scheduled **TV** or **Shelf** video playback, the official YouTube IFrame Player API (`https://www.youtube.com/iframe_api`) is loaded on demand to mount the privacy-enhanced `https://www.youtube-nocookie.com` player.

## Code

### ggwave 0.4.0 — MIT

- Source: https://github.com/ggerganov/ggwave. The React receiver pins the published npm package to 0.4.0; its integrity hash is in pnpm-lock.yaml.
- Used only by the optional Studio radio-code sender. The codec is loaded after an explicit sound action and is excluded from the service-worker precache.
- The full ggwave notice (Georgi Gerganov) and bundled Reed-Solomon notice (Mike Lubinets) are maintained in [licenses/ggwave.txt](../../licenses/ggwave.txt). Production builds preserve both notices in the generated `assets/ggwave-*.js` codec chunk, so they are distributed with the optional code itself.
- The separate ntsc-rs CLI is not bundled. Its optional offline use and GPL-3.0 CLI / permissive core license split are documented in [docs/tv-analog.md](../../docs/tv-analog.md).

### crt-tv-player — MIT
- Source: https://github.com/arleycn/crt-tv-player, `src/styles/tv.css` at commit `ba12b725ef0b5afcb9794efd5d34eff73cb67f97`.
- Used in `style.css`: the keyframes `tv-power-on` (a bright line that opens into the picture) and `tv-roll` (a slow roll bar), copied as is. The durations and the elements they run on are ours.
- Applied only to the station's own screen cards (`.screen-card`). They are never applied to the YouTube player or placed over it.

```
MIT License

Copyright (c) 2026 Arley

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### webgl-crt-shader — MIT
- Source: https://github.com/gingerbeardman/webgl-crt-shader (`LICENSE` verified).
- Adapted in `js/crt-webgl.js`: single-pass barrel distortion (`barrel()`), scanline modulation and corner vignette math for `<video>` / `<canvas>` feeds controlled by this site (such as same-origin or CORS HLS streams). Never attached to the embedded YouTube `<iframe>`.

```
MIT License

Copyright (c) 2025 Matt Sephton @gingerbeardman

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### hls.js (`hls.light.min.js`) — Apache-2.0
- Source: https://github.com/video-dev/hls.js (`v1.5.17`, `dist/hls.light.min.js`), self-hosted at `js/vendor/hls.light.min.js` and loaded lazily only when tuning into the `EMPTY-V: 1948` HLS channel (`tv.patefona.com/tv/live.m3u8`) on browsers without native HLS `<video>` support.
- Copyright (c) 2017 Dailymotion (http://www.dailymotion.com), licensed under the Apache License, Version 2.0 (`http://www.apache.org/licenses/LICENSE-2.0`).

### Phosphor Icons v2 — MIT
- Source: https://github.com/phosphor-icons/core (`@phosphor-icons/core`, Regular/Fill SVG paths in `js/cards.js` and `js/syd-icons.js`).

```
MIT License

Copyright (c) 2020 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Ideas only, no code copied
- Responsive oscilloscope sizing takes the general high-DPI canvas idea from [cadillac-radio](https://github.com/paplessix/cadillac-radio/tree/fb9cd305999268d7f2e1f32db85bfcd6b6677927). The inspected upstream has no license; no source, assets or DSP were copied.
- The radio sleep timer was independently implemented after reviewing [Old Time Radio](https://github.com/codebox/old-time-radio/tree/b763ff2c2f2590d6cf3c2e854090aee5c9c6bce3) (MIT). Its deadline-based behavior works with Patefona's existing continuous streams; no archive recordings or advertisements were imported.
- `js/film.js` (the standby projector's film) follows the common old-film recipe: sepia, grain, vertical scratches, lamp flicker and vignette. That recipe is also behind `OldFilmFilter` in pixijs/filters (MIT). It is written from scratch on Canvas 2D; no shader or other code was taken.
- `js/background-eq.js` implements a standard 6-stage psychoacoustic externalization & distance simulation chain (Mid/Side matrix, ITD + head-shadow crossfeed, air-absorption shelf, early reflections, velvet-noise room IR convolution, gentle bus compression) using native Web Audio API nodes.

## Fonts
- PT Serif and PT Sans Narrow, © 2010 ParaType Ltd., SIL Open Font License 1.1. Full text: `fonts/OFL.txt`.

## Media
- Recordings on the radio, covers and jingles carry their own licences. They are listed on the site's «Credits and licences» page, built from `data/radio-credits.json` and `data/catalog.json`.
- YouTube videos are embedded through the official player (`youtube-nocookie.com`) and belong to their respective rightsholders.
