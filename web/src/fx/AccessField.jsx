import { useEffect, useRef, useState } from "react";
import ShaderCanvas from "./ShaderCanvas";
import { readColor, supportsWebGL2, useFxTier, useThemeMode } from "./env";

/*
 * Sign-in backdrop: streamlines of a steady flow parting around the glass
 * sign-in pane, with light running along them; the pointer is a small second
 * obstacle (recent.design 0ewrq4e, Krea Agent). The lines take the prism
 * colours and sit on a transparent canvas over the light field, quieter
 * behind the headline copy. Full tier only (wide screen, motion allowed,
 * WebGL2); elsewhere the light field shows alone.
 */
const FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uRes;
uniform float uDpr;
uniform float uTime;
uniform vec4 uPanel;
uniform vec4 uText;
uniform vec3 uPointer;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;
uniform vec3 uHead;
uniform float uDark;
uniform float uIntro;

out vec4 outColor;

float hash1(float n) { return fract(sin(n * 91.345 + 47.853) * 43758.5453); }

vec4 over(vec4 dst, vec3 color, float alpha) {
  return vec4(color * alpha + dst.rgb * (1.0 - alpha), alpha + dst.a * (1.0 - alpha));
}

vec3 prism(float t) {
  t = fract(t) * 4.0;
  if (t < 1.0) return mix(uC1, uC2, t);
  if (t < 2.0) return mix(uC2, uC3, t - 1.0);
  if (t < 3.0) return mix(uC3, uC4, t - 2.0);
  return mix(uC4, uC1, t - 3.0);
}

// Stream function (x), potential (y) and a mask (z) for a uniform stream
// running left to right past a rounded body around the pane, plus a small
// body at the pointer.
vec3 flowAt(vec2 p) {
  vec2 c = uPanel.xy + uPanel.zw * 0.5;
  vec2 q = (p - c) / (uPanel.zw * 0.5 + 28.0 * uDpr);
  vec2 q2 = q * q;
  float r2 = sqrt(q2.x * q2.x + q2.y * q2.y);
  float inv = 1.0 / max(r2, 1.0);
  float psi = (p.y - c.y) * (1.0 - inv);
  float phi = (p.x - c.x) * (1.0 + inv);
  vec2 d = p - uPointer.xy;
  float a2 = 1600.0 * uDpr * uDpr * uPointer.z;
  float dd = max(dot(d, d), a2 + 1.0);
  psi -= a2 * d.y / dd;
  phi += a2 * d.x / dd;
  float mask = smoothstep(1.0, 1.12, r2);
  mask *= mix(1.0, smoothstep(0.8, 1.05, dot(d, d) / max(a2, 1.0)), step(0.01, uPointer.z));
  return vec3(psi, phi, mask);
}

// Line coverage (x), running light (y) and the line's index (z) at p.
vec3 streamlines(vec2 p) {
  vec3 f = flowAt(p);
  float v = f.x / (20.0 * uDpr);
  float n = floor(v + 0.5);
  float w = fwidth(v);
  float line = (1.0 - smoothstep(0.3 * w, 1.3 * w, abs(v - n))) * f.z;
  float u = f.y / (230.0 * uDpr) - uTime * 0.45 + hash1(n) * 7.0;
  float k = fract(u);
  float edge = fwidth(u) * 1.5;
  float comet = pow(k / 0.3, 2.0) * (1.0 - smoothstep(0.3 - edge, 0.3, k)) * step(0.42, hash1(n + 17.0));
  return vec3(line, line * comet, n);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec3 s = streamlines(p);
  float x = p.x / uRes.x;
  // The lines draw in from the left, fade at the top and bottom edges, and
  // drop back behind the headline so it reads.
  float fade = 1.0 - smoothstep(uIntro * 1.25 - 0.18, uIntro * 1.25 - 0.02, x);
  fade *= smoothstep(0.0, 0.12 * uRes.y, p.y) * (1.0 - smoothstep(uRes.y - 140.0 * uDpr, uRes.y - 60.0 * uDpr, p.y));
  vec2 inText = step(uText.xy - 28.0 * uDpr, p) * step(p, uText.xy + uText.zw + 28.0 * uDpr);
  fade *= 1.0 - 0.72 * inText.x * inText.y;
  vec3 hue = prism(s.z * 0.061 + x * 0.3 - uTime * 0.015);
  vec4 acc = over(vec4(0.0), hue, s.x * mix(0.3, 0.17, uDark) * fade);
  vec3 head = mix(hue, uHead, mix(0.35, 0.6, uDark));
  outColor = over(acc, head, s.y * mix(0.7, 0.85, uDark) * fade);
}`;

const PALETTE = ["--prism-c", "--prism-v", "--prism-m", "--prism-g"];

export default function AccessField() {
  const tier = useFxTier();
  const mode = useThemeMode();
  const [failed, setFailed] = useState(false);
  const hostRef = useRef(null);
  const state = useRef({
    panel: [0, 0, 0, 0],
    text: [0, 0, 0, 0],
    pointer: [0, 0, 0],
    target: [0, 0, 0],
    colors: [[0.37, 0.9, 1], [0.73, 0.55, 1], [1, 0.37, 0.82], [1, 0.83, 0.43]],
    head: [1, 0.85, 0.6]
  });
  const enabled = !failed && tier === "full" && supportsWebGL2();

  useEffect(() => {
    state.current.colors = PALETTE.map(name => readColor(name));
    state.current.head = mode === "dark" ? [1, 0.88, 0.7] : readColor("--brand-strong");
  }, [mode]);

  useEffect(() => {
    const host = hostRef.current;
    if (!enabled || !host) return undefined;
    const stage = host.parentElement;
    const s = state.current;
    const box = (element, base) => {
      if (!element) return [0, 0, 0, 0];
      const rect = element.getBoundingClientRect();
      return [rect.left - base.left, rect.top - base.top, rect.width, rect.height];
    };
    const measure = () => {
      const base = host.getBoundingClientRect();
      s.panel = box(stage.querySelector(".obsAccessPane"), base);
      s.text = box(stage.querySelector(".obsAccessCopy"), base);
    };
    const move = event => {
      const base = host.getBoundingClientRect();
      s.target = [event.clientX - base.left, event.clientY - base.top, event.pointerType === "touch" ? 0 : 1];
    };
    const leave = () => {
      s.target[2] = 0;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    const panel = stage.querySelector(".obsAccessPane");
    if (panel) observer.observe(panel);
    stage.addEventListener("animationend", measure);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", leave);
    measure();
    return () => {
      observer.disconnect();
      stage.removeEventListener("animationend", measure);
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", leave);
    };
  }, [enabled]);

  if (!enabled) return null;

  const frame = ({ gl, uniform, dpr }, seconds) => {
    const s = state.current;
    const p = s.pointer;
    const t = s.target;
    if (t[2] > 0 && p[2] < 0.02) {
      p[0] = t[0];
      p[1] = t[1];
    }
    p[0] += (t[0] - p[0]) * 0.2;
    p[1] += (t[1] - p[1]) * 0.2;
    p[2] += (t[2] - p[2]) * 0.07;
    gl.uniform4f(uniform("uPanel"), s.panel[0] * dpr, s.panel[1] * dpr, s.panel[2] * dpr, s.panel[3] * dpr);
    gl.uniform4f(uniform("uText"), s.text[0] * dpr, s.text[1] * dpr, s.text[2] * dpr, s.text[3] * dpr);
    gl.uniform3f(uniform("uPointer"), p[0] * dpr, p[1] * dpr, p[2]);
    ["uC1", "uC2", "uC3", "uC4"].forEach((name, index) => gl.uniform3f(uniform(name), ...s.colors[index]));
    gl.uniform3f(uniform("uHead"), ...s.head);
    gl.uniform1f(uniform("uDark"), mode === "dark" ? 1 : 0);
    gl.uniform1f(uniform("uIntro"), Math.min(1, seconds / 1.6));
  };

  return (
    <div ref={hostRef} className="fxAccessField">
      <ShaderCanvas fragment={FRAGMENT} frame={frame} onFail={() => setFailed(true)} />
    </div>
  );
}
