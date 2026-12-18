// A small browser picture effect, independently implemented for Patefona.
// This does not embed ntsc-rs, alter the stream, or take ownership of playback.
const VERTEX = `
attribute vec2 position;
varying vec2 uv;
void main() {
  uv = vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT = `
precision mediump float;
varying vec2 uv;
uniform sampler2D picture;
uniform vec2 pixel;
uniform float clock;
uniform float motion;

vec3 yiq(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)),
    dot(c, vec3(0.596, -0.274, -0.322)),
    dot(c, vec3(0.211, -0.523, 0.312)));
}
float noise(float n) { return fract(sin(n) * 437.585); }
void main() {
  float line = floor(uv.y / pixel.y);
  float field = floor(clock * 12.5);
  float jitter = (noise(line * 0.31 + field) - 0.5) * 0.8;
  float head = smoothstep(0.94, 0.985, uv.y) * sin(line * 0.7 + field) * 2.0;
  vec2 p = uv + vec2((jitter + head) * pixel.x * motion, 0.0);
  vec3 center = yiq(texture2D(picture, p).rgb);
  vec3 left = yiq(texture2D(picture, p - vec2(1.2 * pixel.x, 0.0)).rgb);
  vec3 right = yiq(texture2D(picture, p + vec2(1.2 * pixel.x, 0.0)).rgb);
  // Luma retains detail; delayed, lower-bandwidth chroma leaves a soft colour trail.
  vec2 chroma = center.yz * 0.2
    + yiq(texture2D(picture, p - vec2(2.2 * pixel.x, 0.0)).rgb).yz * 0.5
    + yiq(texture2D(picture, p - vec2(4.5 * pixel.x, 0.0)).rgb).yz * 0.3;
  float luma = center.x * 0.8 + (left.x + right.x) * 0.1;
  luma += (noise(line + field * 1.7) - 0.5) * 0.006 * motion;
  vec3 color = vec3(luma + 0.956 * chroma.x + 0.621 * chroma.y,
    luma - 0.272 * chroma.x - 0.647 * chroma.y,
    luma - 1.106 * chroma.x + 1.703 * chroma.y);
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const FRAME_MS = 1000 / 25;

/** The native video stays underneath. Unsupported/tainted video reveals it immediately. */
export function attachLiveVhs(video: HTMLVideoElement, canvas: HTMLCanvasElement, onUnavailable: () => void): () => void {
  canvas.hidden = true;
  let gl: WebGLRenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let texture: WebGLTexture | null = null;
  const shaders: WebGLShader[] = [];
  let observer: IntersectionObserver | undefined;
  let disposed = false;
  let visible = true;
  let nativeFullscreen = false;
  let frame: number | null = null;
  let videoFrame = false;
  let nextDraw = 0;
  let lastTime = -1;
  const removers: (() => void)[] = [];

  function cancel() {
    if (frame === null) return;
    if (videoFrame) video.cancelVideoFrameCallback(frame);
    else cancelAnimationFrame(frame);
    frame = null;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.hidden = true;
    cancel();
    observer?.disconnect();
    removers.forEach(remove => remove());
    if (gl) {
      if (texture) gl.deleteTexture(texture);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
      shaders.forEach(shader => gl!.deleteShader(shader));
    }
  }
  function fail() {
    if (disposed) return;
    dispose();
    onUnavailable();
  }
  function listen(target: EventTarget, name: string, callback: EventListener) {
    target.addEventListener(name, callback);
    removers.push(() => target.removeEventListener(name, callback));
  }

  try {
    gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false,
      stencil: false, powerPreference: "low-power", preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL unavailable");
    const context = gl;
    program = context.createProgram();
    buffer = context.createBuffer();
    texture = context.createTexture();
    if (!program || !buffer || !texture) throw new Error("Picture resources unavailable");
    for (const [type, source] of [[context.VERTEX_SHADER, VERTEX], [context.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = context.createShader(type);
      if (!shader) throw new Error("Shader unavailable");
      shaders.push(shader);
      context.shaderSource(shader, source);
      context.compileShader(shader);
      if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) throw new Error("Shader unsupported");
      context.attachShader(program, shader);
    }
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error("Picture program unsupported");
    context.useProgram(program);
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(context.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), context.STATIC_DRAW);
    const position = context.getAttribLocation(program, "position");
    context.enableVertexAttribArray(position);
    context.vertexAttribPointer(position, 2, context.FLOAT, false, 0, 0);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, texture);
    for (const name of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T])
      context.texParameteri(context.TEXTURE_2D, name, context.CLAMP_TO_EDGE);
    for (const name of [context.TEXTURE_MIN_FILTER, context.TEXTURE_MAG_FILTER])
      context.texParameteri(context.TEXTURE_2D, name, context.LINEAR);
    context.uniform1i(context.getUniformLocation(program, "picture"), 0);
    const pixel = context.getUniformLocation(program, "pixel");
    const clock = context.getUniformLocation(program, "clock");
    const motion = context.getUniformLocation(program, "motion");
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = preference.matches;
    canvas.dataset.motion = reducedMotion ? "still" : "on";

    function drawable() {
      return !disposed && visible && !document.hidden && !nativeFullscreen && video.readyState >= 2;
    }
    function draw(now: number, force = false) {
      if (!drawable() || !video.videoWidth || !video.videoHeight) return;
      if (!force && (now + 2 < nextDraw || video.currentTime === lastTime)) return;
      nextDraw = force || now - nextDraw > FRAME_MS * 2 ? now + FRAME_MS : nextDraw + FRAME_MS;
      try {
        // A bounded, single-pass 480-line picture, even in fullscreen/HiDPI.
        const scale = Math.min(1, 960 / video.videoWidth, 480 / video.videoHeight);
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== width || canvas.height !== height || lastTime < 0) {
          canvas.width = width;
          canvas.height = height;
          context.viewport(0, 0, width, height);
          context.uniform2f(pixel, 1 / width, 1 / height);
        }
        // Keep mediump arithmetic finite even after a stream has played for days.
        context.uniform1f(clock, reducedMotion ? 0 : video.currentTime % 60);
        context.uniform1f(motion, reducedMotion ? 0 : 1);
        // A cross-origin source without CORS throws here. No pixel readback is needed.
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, video);
        context.drawArrays(context.TRIANGLE_STRIP, 0, 4);
        if (context.isContextLost() || context.getError() !== context.NO_ERROR) throw new Error("Picture draw failed");
        lastTime = video.currentTime;
        canvas.hidden = false;
      } catch { fail(); }
    }
    function schedule() {
      if (frame !== null || !drawable() || video.paused || video.ended) return;
      const callback = (now: number) => { frame = null; draw(now); schedule(); };
      videoFrame = typeof video.requestVideoFrameCallback === "function";
      frame = videoFrame ? video.requestVideoFrameCallback(callback) : requestAnimationFrame(callback);
    }
    function sync() {
      cancel();
      if (!drawable()) { canvas.hidden = true; return; }
      draw(performance.now(), true);
      schedule();
    }
    listen(canvas, "webglcontextlost", event => { event.preventDefault(); fail(); });
    listen(document, "visibilitychange", sync);
    for (const name of ["loadeddata", "playing", "pause", "seeked", "ended", "emptied", "resize"])
      listen(video, name, sync);
    listen(video, "webkitbeginfullscreen", () => { nativeFullscreen = true; sync(); });
    listen(video, "webkitendfullscreen", () => { nativeFullscreen = false; sync(); });
    listen(preference, "change", () => {
      reducedMotion = preference.matches;
      canvas.dataset.motion = reducedMotion ? "still" : "on";
      sync();
    });
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(entries => {
        visible = entries.some(entry => entry.isIntersecting);
        sync();
      });
      observer.observe(video);
    }
    sync();
  } catch { fail(); }
  return dispose;
}
