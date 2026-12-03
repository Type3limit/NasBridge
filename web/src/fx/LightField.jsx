import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import ShaderCanvas from "./ShaderCanvas";
import { supportsWebGL2, useFxTier, useThemeMode } from "./env";

/*
 * The light field under the glass (Obsidian). Three soft pools of coloured
 * light drift behind the panels, with faint caustic filaments where the light
 * would pass through glass; each module has its own palette ("weather"), and
 * the transfer queue adds moving streamlines (recent.design 0ewrq4e). One
 * WebGL2 quad at half resolution and 30 fps; phones, low-power devices,
 * reduced motion and missing WebGL get the CSS gradient in obsidian-base.css,
 * which reads the same palette from <html data-field>.
 *
 * Pages pick the weather with setFieldMode("chat") etc.
 */
let currentMode = "overview";
const listeners = new Set();
export function setFieldMode(mode) {
  if (!mode || mode === currentMode) return;
  currentMode = mode;
  if (typeof document !== "undefined") document.documentElement.dataset.field = mode;
  listeners.forEach(listener => listener());
}
const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const readMode = () => currentMode;

const WEATHER = {
  overview: { c: ["#ffb347", "#1fb5c9", "#7b5cff"], a: [0.5, 0.3, 0.34], flow: 0, caustic: 0.55 },
  explorer: { c: ["#6d5cff", "#1fb5c9", "#ffb347"], a: [0.42, 0.3, 0.2], flow: 0, caustic: 0.35 },
  chat: { c: ["#ff5fd2", "#7b5cff", "#ffb347"], a: [0.34, 0.42, 0.2], flow: 0, caustic: 0.4 },
  terminals: { c: ["#5ee7ff", "#138f9e", "#ffb347"], a: [0.3, 0.42, 0.26], flow: 0, caustic: 0.6 },
  transfers: { c: ["#ffb347", "#5ee7ff", "#ff5fd2"], a: [0.42, 0.28, 0.2], flow: 1, caustic: 0.25 },
  shares: { c: ["#ffd36e", "#ff5fd2", "#5ee7ff"], a: [0.4, 0.3, 0.24], flow: 0, caustic: 0.55 },
  tv: { c: ["#ff4d5e", "#3b5bff", "#ffb347"], a: [0.22, 0.3, 0.14], flow: 0, caustic: 0.18 },
  anime: { c: ["#ff5fd2", "#ffb347", "#3b5bff"], a: [0.3, 0.3, 0.28], flow: 0, caustic: 0.3 },
  access: { c: ["#ffb347", "#7b5cff", "#5ee7ff"], a: [0.46, 0.34, 0.26], flow: 0, caustic: 0.55 },
  admin: { c: ["#7b5cff", "#1fb5c9", "#ffb347"], a: [0.34, 0.3, 0.2], flow: 0, caustic: 0.3 }
};

const hex = value => {
  const n = parseInt(value.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const mixWhite = (rgb, amount) => rgb.map(channel => channel + (1 - channel) * amount);

function target(mode, light) {
  const weather = WEATHER[mode] || WEATHER.overview;
  const colors = weather.c.map(hex).map(rgb => (light ? mixWhite(rgb, 0.35) : rgb));
  return {
    base: light ? hex("#e8e9ef") : hex("#0b0c12"),
    c1: colors[0], c2: colors[1], c3: colors[2],
    amp: weather.a.map(value => (light ? value * 0.9 : value * 0.62)),
    flow: weather.flow,
    caustic: weather.caustic * (light ? 0.5 : 1),
    light: light ? 1 : 0
  };
}

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uBase, uC1, uC2, uC3, uAmp;
uniform float uFlow, uCaustic, uLight;
uniform vec2 uPointer;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
float pool(vec2 p, vec2 c, float r) { vec2 d = p - c; return exp(-dot(d, d) / (r * r)); }

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  uv.y = 1.0 - uv.y;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;
  vec2 warp = vec2(fbm(p * 1.3 + t * 0.02), fbm(p * 1.3 - t * 0.017 + 4.0)) - 0.5;
  vec2 q = p + warp * 0.2;
  vec2 c1 = vec2((0.16 + 0.08 * sin(t * 0.031)) * aspect, 0.1 + 0.07 * cos(t * 0.027));
  vec2 c2 = vec2((0.88 + 0.06 * cos(t * 0.023)) * aspect, 0.28 + 0.09 * sin(t * 0.035));
  vec2 c3 = vec2((0.56 + 0.12 * sin(t * 0.019)) * aspect, 1.04 + 0.05 * cos(t * 0.029));
  float a1 = pool(q, c1, 0.58) * uAmp.x;
  float a2 = pool(q, c2, 0.5) * uAmp.y;
  float a3 = pool(q, c3, 0.64) * uAmp.z;
  float ap = pool(q, vec2(uPointer.x * aspect, uPointer.y), 0.32) * 0.16;
  float n = fbm(q * 3.0 + vec2(t * 0.03, -t * 0.02));
  float filament = pow(1.0 - abs(sin(n * 17.0)), 16.0);
  vec3 prism = 0.5 + 0.5 * cos(6.2831 * (n * 1.4 + vec3(0.0, 0.33, 0.67)) + t * 0.05);
  float glow = a1 + a2 + a3;
  float streak = 0.0;
  if (uFlow > 0.001) {
    float y = q.y + 0.08 * sin(q.x * 2.2 + t * 0.15) + 0.04 * sin(q.x * 5.1 - t * 0.22);
    float s = abs(fract(y * 20.0) - 0.5);
    streak = smoothstep(0.05, 0.0, s) * pow(0.5 + 0.5 * sin(q.x * 2.6 - t * 1.1 + floor(y * 20.0) * 1.7), 6.0) * uFlow;
  }
  vec3 col;
  if (uLight > 0.5) {
    col = uBase;
    col = mix(col, uC1, clamp(a1, 0.0, 1.0));
    col = mix(col, uC2, clamp(a2, 0.0, 1.0));
    col = mix(col, uC3, clamp(a3 + ap, 0.0, 1.0));
    col += prism * filament * uCaustic * (glow + 0.2) * 0.35;
    col = mix(col, uC1 * 0.85, streak * 0.35);
  } else {
    col = uBase + uC1 * a1 + uC2 * a2 + uC3 * a3 + mix(uC1, uC3, 0.5) * ap;
    col += prism * filament * uCaustic * (glow + 0.12) * 0.55;
    col += uC1 * streak * 0.3;
    float vignette = smoothstep(1.3, 0.3, length((uv - 0.5) * vec2(1.1, 1.0)));
    col *= mix(0.78, 1.0, vignette);
  }
  col += (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 160.0;
  outColor = vec4(col, 1.0);
}`;

const lerp = (from, to, k) => from + (to - from) * k;
const lerp3 = (from, to, k) => from.map((value, index) => lerp(value, to[index], k));

export default function LightField() {
  const mode = useSyncExternalStore(subscribe, readMode, readMode);
  const tier = useFxTier();
  const theme = useThemeMode();
  const [failed, setFailed] = useState(false);
  const goal = useRef(target(mode, theme === "light"));
  const state = useRef(null);
  const pointer = useRef({ x: 0.5, y: 0.4, tx: 0.5, ty: 0.4 });
  goal.current = target(mode, theme === "light");

  useEffect(() => {
    document.documentElement.dataset.field = mode;
  }, [mode]);

  const animated = tier === "full" && !failed && supportsWebGL2();

  useEffect(() => {
    if (!animated) return undefined;
    const move = event => {
      pointer.current.tx = event.clientX / window.innerWidth;
      pointer.current.ty = event.clientY / window.innerHeight;
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [animated]);

  if (!animated) return <div className="lightField static" aria-hidden="true" />;

  const frame = ({ gl, uniform }) => {
    const want = goal.current;
    // A theme flip snaps (the page itself changes under a reveal); module changes glide.
    if (!state.current || state.current.light !== want.light) state.current = JSON.parse(JSON.stringify(want));
    const now = state.current;
    const k = 0.06;
    now.base = lerp3(now.base, want.base, k);
    now.c1 = lerp3(now.c1, want.c1, k);
    now.c2 = lerp3(now.c2, want.c2, k);
    now.c3 = lerp3(now.c3, want.c3, k);
    now.amp = lerp3(now.amp, want.amp, k);
    now.flow = lerp(now.flow, want.flow, k);
    now.caustic = lerp(now.caustic, want.caustic, k);
    now.light = want.light;
    const p = pointer.current;
    p.x = lerp(p.x, p.tx, 0.05);
    p.y = lerp(p.y, p.ty, 0.05);
    gl.uniform3f(uniform("uBase"), ...now.base);
    gl.uniform3f(uniform("uC1"), ...now.c1);
    gl.uniform3f(uniform("uC2"), ...now.c2);
    gl.uniform3f(uniform("uC3"), ...now.c3);
    gl.uniform3f(uniform("uAmp"), ...now.amp);
    gl.uniform1f(uniform("uFlow"), now.flow);
    gl.uniform1f(uniform("uCaustic"), now.caustic);
    gl.uniform1f(uniform("uLight"), now.light);
    gl.uniform2f(uniform("uPointer"), p.x, p.y);
  };

  return (
    <div className="lightField" aria-hidden="true">
      <ShaderCanvas fragment={FRAGMENT} maxDpr={0.5} fps={30} frame={frame} onFail={() => setFailed(true)} />
    </div>
  );
}
