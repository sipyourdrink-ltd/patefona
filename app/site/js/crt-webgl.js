// Client-side WebGL 1.0 CRT filter for OUR OWN <video> / <canvas> feeds ONLY (e.g. CORS HLS tv.patefona.com).
// NEVER attached to the YouTube <iframe> (YouTube RMF & Developer Policies III.I.6–7 forbid overlays or video filters).
// Shader math adapted from gingerbeardman/webgl-crt-shader (MIT) + Patefona's 1948 / 1926 tone curves.
// Automatically falls back to attachScreenFx (2D Canvas) if WebGL is unavailable or [data-perf="low"] is active.

import { attachScreenFx } from "./screenfx.js?v=2026-12-04b";

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Single-pass CRT shader: barrel curvature, phosphor tint (1948 cool P4 kinescope or 1926 neon Baird),
// scanlines, aperture mask, AC hum bar, subtle grain, and corner vignette.
const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_time;
uniform float u_mode; // 0.0 = 1948 kinescope, 1.0 = 1926 Baird 30-line (Radio disc), 2.0 = 1926 warm amber/sepia nitrate cinema (TV 1948)

vec2 barrel(vec2 uv, float amt) {
  vec2 cc = uv - 0.5;
  float dist = dot(cc, cc) * amt;
  return uv + cc * (1.0 + dist) * dist;
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  float bAmt = u_mode > 1.5 ? 0.07 : (u_mode > 0.5 ? 0.08 : 0.14);
  vec2 uv = barrel(v_uv, bAmt);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    gl_FragColor = vec4(0.02, 0.02, 0.02, 1.0);
    return;
  }

  if (u_mode > 1.5) {
    // 1926 Cinema / Early Valve Projection: FULL spatial resolution (zero 30-column quantization!),
    // warm amber/sepia nitrate silver-halide tone curve, subtle ~17 fps shutter breath, fine grain & soft vignette.
    vec3 src = texture2D(u_tex, uv).rgb;
    float lum = 0.299 * src.r + 0.587 * src.g + 0.114 * src.b;
    lum = clamp(0.035 + lum * 0.965, 0.0, 1.0);
    lum = clamp((lum - 0.48) * 1.14 + 0.50, 0.0, 1.0);
    float scan = 0.94 + 0.06 * sin(uv.y * u_res.y * 1.25);
    float shutter = 0.97 + 0.03 * sin(u_time * 34.0);
    float grain = (hash(uv * u_res + fract(u_time) * 83.0) - 0.5) * 0.04;
    vec2 cd = (uv - 0.5) * 1.72;
    float vig = clamp(1.0 - dot(cd, cd) * 0.32, 0.22, 1.0);
    float v = clamp((lum * scan * shutter + grain) * vig, 0.0, 1.0);
    vec3 sepia = vec3(
      clamp(pow(v, 0.90) * 1.06, 0.0, 1.0),
      clamp(pow(v, 1.03) * 0.84, 0.0, 1.0),
      clamp(pow(v, 1.24) * 0.54, 0.0, 1.0)
    );
    gl_FragColor = vec4(sepia, 1.0);
    return;
  }

  if (u_mode > 0.5) {
    // 1926 Baird 30-line vertical mechanical scan + neon lamp phosphor
    float colIdx = floor(uv.x * 30.0);
    float colPhase = fract(uv.x * 30.0);
    vec2 qUv = vec2((colIdx + 0.5) / 30.0, floor(uv.y * 48.0) / 48.0);
    vec3 src = texture2D(u_tex, qUv).rgb;
    float lum = pow(dot(src, vec3(0.299, 0.587, 0.114)), 1.12);
    float gap = smoothstep(0.0, 0.16, colPhase) * (1.0 - smoothstep(0.76, 0.96, colPhase));
    vec3 neon = vec3(
      clamp(lum * 2.15, 0.0, 1.0),
      clamp((lum - 0.24) * 1.35, 0.0, 1.0) * 0.48 + clamp(lum * 2.15, 0.0, 1.0) * 0.08,
      clamp((lum - 0.68) * 1.5, 0.0, 1.0) * 0.32
    );
    float vig = 1.0 - dot(uv - 0.5, uv - 0.5) * 1.35;
    gl_FragColor = vec4(neon * gap * clamp(vig, 0.15, 1.0), 1.0);
    return;
  }

  // 1948 P4 monochrome kinescope + subtle chromatic edge fringe + scanlines + hum bar
  float fringe = 0.0012 * (0.3 + length(uv - 0.5));
  float r = texture2D(u_tex, uv + vec2(fringe, 0.0)).r;
  float g = texture2D(u_tex, uv).g;
  float b = texture2D(u_tex, uv - vec2(fringe, 0.0)).b;
  float luma = 0.299 * r + 0.587 * g + 0.114 * b;
  // Lift deep shadows slightly (1948 kinescope look curve: 0 -> 0.045, mid preserved)
  luma = clamp(0.042 + luma * 0.958, 0.0, 1.0);
  luma = clamp((luma - 0.5) * 1.10 + 0.51, 0.0, 1.0);

  // Horizontal raster scanlines
  float scan = 0.88 + 0.12 * sin(uv.y * u_res.y * 1.45);
  // Slow 50 Hz mains hum bar
  float humPos = fract(u_time * 0.09);
  float hum = 1.0 + 0.035 * exp(-pow((uv.y - humPos) * 8.0, 2.0));
  // Subtle film/RF grain
  float grain = (hash(uv * u_res + fract(u_time) * 97.0) - 0.5) * 0.045;
  // Tube corner vignette
  vec2 d = (uv - 0.5) * 1.82;
  float vig = clamp(1.0 - dot(d, d) * 0.34, 0.18, 1.0);

  float v = clamp((luma * scan * hum + grain) * vig, 0.0, 1.0);
  // Warm-silver P4 kinescope phosphor tint
  gl_FragColor = vec4(v * 0.97, v * 0.985, v * 1.0, 1.0);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export function attachWebglCrt(source, { kind = "kinescope", isLive = () => true, before } = {}) {
  if (!(source instanceof HTMLVideoElement || source instanceof HTMLCanvasElement)) {
    throw new TypeError("attachWebglCrt: only a <video> or <canvas> controlled by this site");
  }
  const lowPerf = () => document.documentElement.dataset.perf === "low";
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (lowPerf()) return attachScreenFx(source, { kind, isLive, before });

  const canvas = document.createElement("canvas");
  canvas.className = `screen-fx screen-fx--webgl screen-fx--${kind}`;
  canvas.setAttribute("aria-hidden", "true");

  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return attachScreenFx(source, { kind, isLive, before });

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) return attachScreenFx(source, { kind, isLive, before });

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return attachScreenFx(source, { kind, isLive, before });
  gl.useProgram(prog);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "a_pos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const uRes = gl.getUniformLocation(prog, "u_res");
  const uTime = gl.getUniformLocation(prog, "u_time");
  const uMode = gl.getUniformLocation(prog, "u_mode");

  let curKind = kind;
  let raf = 0, last = 0, visible = false, lost = false;

  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; cancelAnimationFrame(raf); raf = 0; });
  canvas.addEventListener("webglcontextrestored", () => { lost = false; kick(); });

  function fit() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round((canvas.clientWidth || 480) * dpr));
    const h = Math.max(1, Math.round((canvas.clientHeight || 270) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  function renderFrame(ts, moving) {
    if (lost) return;
    fit();
    before?.(ts, moving);
    const sw = source.videoWidth || source.width;
    const sh = source.videoHeight || source.height;
    if (!sw || !sh) return;
    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return; // CORS-tainted video safeguard
    }
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, moving ? (ts / 1000) % 1000 : 0);
    const modeVal = curKind === "cinema1926" ? 2.0 : curKind === "baird" ? 1.0 : 0.0;
    gl.uniform1f(uMode, modeVal);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function loop(ts) {
    raf = 0;
    if (!canvas.isConnected) { destroy(); return; }
    const active = visible && !document.hidden && !reduced() && isLive();
    if (!active) { renderFrame(ts, false); return; }
    const step = curKind === "baird" ? 80 : curKind === "cinema1926" ? 58 : 40; // 12.5 fps Baird / ~17 fps 1926 nitrate / 25 fps PAL kinescope
    if (ts - last >= step - 2) { last = ts; renderFrame(ts, true); }
    raf = requestAnimationFrame(loop);
  }

  const kick = () => { if (!raf && !lost) raf = requestAnimationFrame(loop); };
  const io = new IntersectionObserver((entries) => { visible = entries.some((x) => x.isIntersecting); kick(); });
  io.observe(canvas);
  document.addEventListener("visibilitychange", kick);

  function setKind(nextKind) {
    curKind = nextKind;
    canvas.className = `screen-fx screen-fx--webgl screen-fx--${curKind}`;
    renderFrame(performance.now(), false);
    kick();
  }

  function destroy() {
    cancelAnimationFrame(raf);
    raf = 0;
    io.disconnect();
    document.removeEventListener("visibilitychange", kick);
    try { gl.deleteTexture(tex); gl.deleteBuffer(quad); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs); } catch {}
  }

  return { canvas, kick, setKind, render: () => renderFrame(performance.now(), false), destroy };
}
