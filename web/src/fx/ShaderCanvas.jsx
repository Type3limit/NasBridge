import { useEffect, useRef } from "react";

/*
 * A full-surface WebGL2 fragment shader, with no library. The owner gives
 * the fragment source plus two callbacks: setup(ctx) once after linking
 * (textures; may return a cleanup) and frame(ctx, seconds) before each draw
 * (uniforms). uRes, uDpr and uTime are always set. The loop pauses while
 * the canvas is off screen or the tab is hidden. If WebGL2 is missing, the
 * shader fails to build or the context is lost, onFail runs so the owner
 * can fall back to its static picture.
 */
const VERTEX = `#version 300 es
in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  console.warn("[fx] shader did not compile:", gl.getShaderInfoLog(shader));
  gl.deleteShader(shader);
  return null;
}

export default function ShaderCanvas({ fragment, className = "", maxDpr = 1.5, fps = 0, setup, frame, onFail }) {
  const canvasRef = useRef(null);
  const handlers = useRef({ setup, frame, onFail });
  handlers.current = { setup, frame, onFail };

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
    if (!gl) {
      handlers.current.onFail?.();
      return undefined;
    }
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragmentShader = compile(gl, gl.FRAGMENT_SHADER, fragment);
    const program = gl.createProgram();
    if (vertex && fragmentShader) {
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
    }
    if (!vertex || !fragmentShader || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      handlers.current.onFail?.();
      return undefined;
    }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "aPosition");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(program);

    const locations = new Map();
    const uniform = name => {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
      return locations.get(name);
    };
    let raf = 0;
    let timer = 0;
    let alive = true;
    let onScreen = true;
    // fps > 0 caps the frame rate (ambient backgrounds do not need 60). The
    // next frame is asked for only when it is due: every requested frame runs
    // the page's whole frame update, drawn or not.
    const minGap = fps > 0 ? 1000 / fps : 0;
    const next = wait => {
      if (!onScreen || document.hidden) return;
      if (wait > 6) {
        timer = setTimeout(() => {
          timer = 0;
          if (alive && !raf) raf = requestAnimationFrame(draw);
        }, wait - 6);
      } else {
        raf = requestAnimationFrame(draw);
      }
    };
    let lastDraw = -Infinity;
    const started = performance.now();
    const ctx = { gl, canvas, uniform, width: 1, height: 1, dpr: 1, requestDraw: () => kick() };
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      ctx.dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
      ctx.width = Math.max(1, Math.round(rect.width * ctx.dpr));
      ctx.height = Math.max(1, Math.round(rect.height * ctx.dpr));
      if (canvas.width !== ctx.width) canvas.width = ctx.width;
      if (canvas.height !== ctx.height) canvas.height = ctx.height;
      gl.viewport(0, 0, ctx.width, ctx.height);
    };
    const draw = now => {
      raf = 0;
      if (!alive) return;
      if (minGap && now - lastDraw < minGap - 2) {
        next(minGap - (now - lastDraw));
        return;
      }
      lastDraw = now;
      const seconds = (now - started) / 1000;
      gl.uniform2f(uniform("uRes"), ctx.width, ctx.height);
      gl.uniform1f(uniform("uDpr"), ctx.dpr);
      gl.uniform1f(uniform("uTime"), seconds);
      handlers.current.frame?.(ctx, seconds);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      next(minGap);
    };
    function kick() {
      if (alive && !raf && !timer) raf = requestAnimationFrame(draw);
    }
    const cleanupSetup = handlers.current.setup?.(ctx);
    const resizeObserver = new ResizeObserver(() => {
      resize();
      kick();
    });
    resizeObserver.observe(canvas);
    const intersection = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      if (onScreen) kick();
    });
    intersection.observe(canvas);
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const onLost = event => {
      event.preventDefault();
      alive = false;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      handlers.current.onFail?.();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    resize();
    kick();
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      resizeObserver.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      if (typeof cleanupSetup === "function") cleanupSetup();
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragmentShader);
    };
  }, [fragment, maxDpr, fps]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
