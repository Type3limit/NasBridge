import { useEffect, useMemo, useRef, useState } from "react";
import MediaVortex from "./MediaVortex";
import ErrorBoundary from "../components/ErrorBoundary";
import { hashString, seededRandom, supportsWebGL2, useFxTier, useThemeMode } from "./env";

/*
 * Screen 1 of 指挥中心: the NAS as a galaxy round the greeting. Each arm is a
 * storage node, dimmer while it is offline; the spiked stars on it are its
 * files, coloured by kind; the newest pictures and videos ride the arms as
 * discs (glass bubbles until their thumbnails arrive), the newest largest and
 * nearest the bright ring round the greeting. It opens with a warp out of the
 * ring; the pointer tilts it and lights the stars nearby; a disc names its
 * file on hover and opens it on click.
 *
 * One WebGL2 canvas and two instanced draws, so a frame adds next to no style
 * work to the page. 30 fps (60 during the warp); it rests off screen and after
 * 20 s without input. The lite tier (phones, data saver, few cores) and
 * reduced motion get one still frame. Without WebGL2, or when the context is
 * lost, the CSS vortex takes over.
 */

const EYE = 0.47;            // radius of the clear eye round the greeting (galaxy units)
const OUTER = 1.6;
const TWIST = 2.3;           // how far an arm winds per e-fold of radius
const PITCH = 1.0;           // tilt of the disc, rad (about 57 degrees)
const CAM = 2.6;             // camera distance, galaxy units
const TURN_SECONDS = 220;    // one turn of the arms
const RING_SPIN = 4.5;       // the ring turns this much faster
const INTRO_MS = 1900;
const MAX_DISCS = 24;
const TILE = 160;
const GRID = [6, 4];         // atlas tiles: columns, rows
const REST_AFTER_MS = 20000;
const WAKE_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "scroll"];
const KIND = { dust: 0, cloud: 1, ring: 2, file: 3 };

const COLOR = {
  white: [1, 0.95, 0.88], amber: [1, 0.7, 0.28], gold: [1, 0.83, 0.43], teal: [0.12, 0.71, 0.79], cyan: [0.37, 0.91, 1],
  violet: [0.48, 0.36, 1], magenta: [1, 0.37, 0.82], ice: [0.66, 0.72, 1], slate: [0.55, 0.6, 0.85]
};
const isMedia = mime => /^(image|video)\//.test(String(mime || ""));
function fileColor(mime = "") {
  if (mime.startsWith("image/")) return COLOR.amber;
  if (mime.startsWith("video/")) return COLOR.magenta;
  if (mime.startsWith("audio/")) return COLOR.cyan;
  if (/^text\/|pdf|document|sheet|presentation|msword/.test(mime)) return COLOR.ice;
  return COLOR.teal;
}
// Newest first, each date read once: parsing inside the comparator costs
// tens of milliseconds on a library of thousands.
const byNewest = list => list.map(file => [Date.parse(file.createdAt || 0) || 0, file]).sort((a, b) => b[0] - a[0]).map(([, file]) => file);

// Where a point of the disc lands on screen; the shader does the same sum.
function project(r, theta, height, spin, tilt, view) {
  const angle = theta + spin;
  const x = r * Math.cos(angle);
  const y = r * Math.sin(angle);
  const cp = Math.cos(tilt[0]);
  const sp = Math.sin(tilt[0]);
  const y1 = y * cp - height * sp;
  const z1 = y * sp + height * cp;
  const cy = Math.cos(tilt[1]);
  const sy = Math.sin(tilt[1]);
  const x2 = x * cy + z1 * sy;
  const z2 = -x * sy + z1 * cy;
  const persp = CAM / (CAM + z2);
  return { x: view.cx + x2 * view.scale * persp, y: view.cy - y1 * view.scale * persp, persp, depth: z2 };
}

function armAngle(arm, arms, base) {
  return base + (arm / arms) * Math.PI * 2;
}

// Stars, clouds and the ring, as instance data: orbit (r, theta, height,
// size px), colour (rgb, strength), meta (kind, spin rate, seed, warp delay).
function buildParticles(clients, files) {
  // An arm for each storage node, up to five; a single node gets two. With no
  // nodes, three arms, all lit.
  const nodes = clients.slice(0, 5);
  const arms = nodes.length ? Math.max(2, nodes.length) : 3;
  const nodeOf = arm => (nodes.length ? nodes[arm % nodes.length] : null);
  const armOnline = Array.from({ length: arms }, (_, k) => (nodeOf(k) ? nodeOf(k).status === "online" : true));
  // A fixed seed: the stars keep their places when the nodes load or change state.
  const random = seededRandom(hashString("nasbridge-galaxy"));
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(Math.PI * 2 * random());
  const base = random() * Math.PI * 2;
  const data = [];
  const push = (r, theta, height, size, color, strength, kind, spin, delay) => {
    data.push(r, theta, height, size, color[0], color[1], color[2], strength, kind, spin, random(), delay);
  };
  const onArm = (arm, t, spread) => {
    const r = EYE * 1.05 + (OUTER - EYE * 1.05) * t;
    const theta = armAngle(arm, arms, base) + TWIST * Math.log(r / EYE) + gauss() * spread * (0.55 + t);
    return [r * (1 + gauss() * 0.03), theta];
  };
  const pick = list => list[Math.floor(random() * list.length)];

  // Arm stars, most of them close to the arm's line: bright on an online
  // node's arm, cool and faint on an offline one.
  for (let i = 0; i < 5200; i += 1) {
    const arm = i % arms;
    const t = Math.pow(random(), 0.75);
    const [r, theta] = onArm(arm, t, random() < 0.72 ? 0.13 : 0.34);
    const warm = armOnline[arm];
    const color = warm ? pick([COLOR.white, COLOR.white, COLOR.ice, COLOR.gold, COLOR.cyan, COLOR.violet, COLOR.magenta]) : pick([COLOR.ice, COLOR.slate, COLOR.violet]);
    const size = random() < 0.06 ? 4.5 + random() * 3.5 : 2 + random() * 2.2;
    push(r, theta, gauss() * 0.02, size, color, (warm ? 1 : 0.42) * (0.45 + random() * 0.55), KIND.dust, 1, t * 0.35 + random() * 0.08);
  }
  // A faint disc between the arms, reaching past the edges.
  for (let i = 0; i < 900; i += 1) {
    const t = Math.pow(random(), 0.9);
    const r = EYE * 1.08 + (OUTER * 1.25 - EYE * 1.08) * t;
    push(r, random() * Math.PI * 2, gauss() * 0.03, 1.6 + random() * 1.8, pick([COLOR.white, COLOR.ice, COLOR.slate]), 0.3 + random() * 0.3, KIND.dust, 1, t * 0.35 + random() * 0.1);
  }
  // Glowing clouds along the arms.
  for (let i = 0; i < 160; i += 1) {
    const arm = i % arms;
    const t = 0.04 + Math.pow(random(), 0.85) * 0.8;
    const [r, theta] = onArm(arm, t, 0.12);
    const color = armOnline[arm] ? pick([COLOR.violet, COLOR.magenta, COLOR.teal, COLOR.violet, COLOR.amber]) : pick([COLOR.violet, COLOR.slate]);
    push(r, theta, 0, 60 + random() * 100, color, (armOnline[arm] ? 0.3 : 0.13) * (0.5 + random() * 0.5), KIND.cloud, 1, t * 0.35);
  }
  // The ring round the eye, and its glow.
  for (let i = 0; i < 1800; i += 1) {
    const r = EYE * (1 + gauss() * 0.014);
    push(r, random() * Math.PI * 2, gauss() * 0.004, 1.5 + random() * 2.2, random() < 0.65 ? COLOR.white : COLOR.gold, 1, KIND.ring, RING_SPIN, random() * 0.05);
  }
  for (let i = 0; i < 90; i += 1) {
    push(EYE * (1 + gauss() * 0.01), random() * Math.PI * 2, 0, 24 + random() * 30, random() < 0.6 ? COLOR.gold : COLOR.amber, 0.2, KIND.cloud, RING_SPIN, 0);
  }
  // Files: a spiked star each on its node's arms, the newest nearest the ring.
  const armsOf = new Map();
  for (let k = 0; k < arms; k += 1) {
    const id = nodeOf(k)?.id;
    if (!armsOf.has(id)) armsOf.set(id, []);
    armsOf.get(id).push(k);
  }
  const dealt = new Map();
  const byArm = new Map();
  for (const file of byNewest(files).slice(0, 400)) {
    const own = armsOf.get(file.clientId);
    const turn = dealt.get(file.clientId) || 0;
    dealt.set(file.clientId, turn + 1);
    const arm = own ? own[turn % own.length] : hashString(String(file.clientId || "")) % arms;
    if (!byArm.has(arm)) byArm.set(arm, []);
    byArm.get(arm).push(file);
  }
  for (const [arm, list] of byArm) {
    list.forEach((file, rank) => {
      const t = 0.04 + 0.62 * Math.pow(rank / Math.max(1, list.length - 1), 0.8);
      const [r, theta] = onArm(arm, t, 0.16);
      const size = 12 + Math.min(12, Math.log10(Math.max(1, Number(file.size) || 1)) * 1.2);
      push(r, theta, gauss() * 0.01, size, fileColor(String(file.mimeType || "")), armOnline[arm] ? 0.95 : 0.5, KIND.file, 1, t * 0.35 + 0.05);
    });
  }
  return { data: new Float32Array(data), count: data.length / 12, arms, base };
}

// The newest media as discs, dealt round the arms (at most eight to an arm,
// so two arms are not crowded), newest innermost and largest.
function discSlots(media, arms, base) {
  const count = Math.min(MAX_DISCS, media.length, arms * 8);
  const rows = Math.max(1, Math.ceil(count / arms));
  const random = seededRandom(7);
  return media.slice(0, count).map((file, j) => {
    const arm = j % arms;
    const t = (Math.floor(j / arms) + 0.5) / rows;
    const r = EYE * 1.22 + (1.08 - EYE * 1.22) * Math.pow(t, 0.9);
    const theta = armAngle(arm, arms, base) + TWIST * Math.log(r / EYE) + (random() - 0.5) * 0.24;
    return { file, key: String(file.id ?? file.path), r, theta, size: 32 + 60 * Math.pow(1 - j / MAX_DISCS, 1.3), hue: (j * 0.137) % 1 };
  });
}

const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aOrbit;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec4 aMeta;
uniform vec2 uRes;
uniform vec2 uCenter;
uniform float uScale;
uniform float uSpin;
uniform float uTime;
uniform vec2 uTilt;
uniform float uIntro;
uniform vec3 uPointer;
uniform float uDpr;
out vec2 vUv;
out vec3 vColor;
out float vAlpha;
flat out float vKind;
const float CAM = ${CAM.toFixed(2)};
const float EYE = ${EYE.toFixed(3)};
void main() {
  float kind = aMeta.x;
  float angle = aOrbit.y + uSpin * aMeta.y;
  // The warp: each particle flies out of the eye to its orbit, inner ones first.
  float k = clamp((uIntro - aMeta.w) / 0.5, 0.0, 1.0);
  float e = 1.0 - pow(1.0 - k, 3.0);
  float r = mix(EYE * 0.55, aOrbit.x, e);
  vec3 p = vec3(r * cos(angle), r * sin(angle), aOrbit.z);
  float cp = cos(uTilt.x), sp = sin(uTilt.x);
  p = vec3(p.x, p.y * cp - p.z * sp, p.y * sp + p.z * cp);
  float cy = cos(uTilt.y), sy = sin(uTilt.y);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  float persp = CAM / (CAM + p.z);
  vec2 at = uCenter + vec2(p.x, -p.y) * uScale * persp;
  float size = max(aOrbit.w * persp * uScale / 640.0, 1.5 / uDpr);
  float light = 1.0;
  if (kind < 0.5 || kind > 2.5) light *= 0.78 + 0.22 * sin(uTime * (0.8 + aMeta.z * 2.4) + aMeta.z * 50.0);
  // The ring is brighter on the side that comes toward the viewer.
  if (kind > 1.5 && kind < 2.5) light *= 1.0 - 0.6 * cos(angle);
  float d = length(at - uPointer.xy);
  float near = uPointer.z * exp(-d * d / 26000.0);
  light *= 1.0 + 1.5 * near;
  size *= 1.0 + 0.4 * near;
  float fly = (1.0 - e) * step(0.0001, k);
  vec2 dir = at - uCenter;
  dir = length(dir) > 0.001 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 side = vec2(-dir.y, dir.x);
  float stretch = 1.0 + (kind < 0.5 || kind > 2.5 ? 10.0 * fly : 0.0);
  light *= (1.0 + 1.2 * fly) * step(0.0001, k);
  vec2 pos = at + dir * aCorner.x * size * stretch * 0.5 + side * aCorner.y * size * 0.5;
  gl_Position = vec4(pos / uRes * 2.0 - 1.0, 0.0, 1.0);
  gl_Position.y = -gl_Position.y;
  vUv = aCorner;
  vColor = aColor.rgb;
  vAlpha = aColor.a * light;
  vKind = kind;
}`;

const PARTICLE_FS = `#version 300 es
precision mediump float;
in vec2 vUv;
in vec3 vColor;
in float vAlpha;
flat in float vKind;
uniform float uLight;
out vec4 outColor;
void main() {
  float d2 = dot(vUv, vUv);
  if (d2 > 1.0) discard;
  float a;
  if (vKind < 0.5) a = exp(-d2 * 5.0);
  else if (vKind < 1.5) a = exp(-d2 * 3.0) * (1.0 - d2);
  else if (vKind < 2.5) a = exp(-d2 * 6.0);
  else {
    vec2 q = abs(vUv);
    a = exp(-d2 * 12.0) + 0.75 * (exp(-q.x * 14.0) * (1.0 - q.y) + exp(-q.y * 14.0) * (1.0 - q.x));
  }
  a *= vAlpha;
  if (uLight > 0.5) {
    // On the light page: stars as ink, the ring as amber, clouds as tints.
    bool cloud = vKind > 0.5 && vKind < 1.5;
    vec3 ink = cloud ? vColor : vKind > 1.5 && vKind < 2.5 ? mix(vColor, vec3(0.62, 0.34, 0.04), 0.55) : mix(vColor, vec3(0.16, 0.13, 0.38), 0.45);
    float k = cloud ? 0.55 : vKind > 1.5 && vKind < 2.5 ? 1.5 : 1.15;
    outColor = vec4(ink * a * k, min(1.0, a * k));
  } else {
    outColor = vec4(vColor * a, a * 0.25);
  }
}`;

const DISC_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aDisc;
layout(location = 2) in vec4 aState;
uniform vec2 uRes;
out vec2 vUv;
flat out float vTile;
out float vHover;
out float vAlpha;
out float vHue;
const float GLOW = 1.35;
void main() {
  vec2 pos = aDisc.xy + aCorner * aDisc.z * 0.5 * GLOW;
  gl_Position = vec4(pos / uRes * 2.0 - 1.0, 0.0, 1.0);
  gl_Position.y = -gl_Position.y;
  vUv = aCorner * GLOW;
  vTile = aDisc.w;
  vHover = aState.x;
  vAlpha = aState.y;
  vHue = aState.z;
}`;

const DISC_FS = `#version 300 es
precision mediump float;
in vec2 vUv;
flat in float vTile;
in float vHover;
in float vAlpha;
in float vHue;
uniform sampler2D uAtlas;
uniform vec2 uGrid;
uniform float uLight;
out vec4 outColor;
vec3 prism(float h) { return 0.55 + 0.45 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67))); }
void main() {
  float d = length(vUv);
  float aa = fwidth(d) * 1.2;
  float disc = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
  vec2 l = vUv - vec2(-0.4, -0.48);
  float shine = exp(-dot(l, l) * 9.0);
  float rim = smoothstep(0.84, 0.97, d);
  vec3 color;
  float body;
  if (vTile >= 0.0) {
    vec2 cell = vec2(mod(vTile, uGrid.x), floor(vTile / uGrid.x));
    color = texture(uAtlas, (cell + clamp(vUv * 0.5 + 0.5, 0.004, 0.996)) / uGrid).rgb;
    color *= (0.86 + 0.26 * exp(-dot(l, l) * 1.6)) * mix(1.0, 0.72, smoothstep(0.62, 1.0, d));
    color += rim * (0.2 + 0.45 * vHover) + shine * 0.22;
    body = 1.0;
  } else {
    // No thumbnail yet: a glass bubble, clear in the middle, tinted at the edge.
    float edge = smoothstep(0.35, 1.0, d);
    color = prism(vHue) * (0.35 + 0.65 * edge) + rim * (0.35 + 0.45 * vHover) + shine * 0.6;
    body = 0.22 + 0.5 * edge + 0.5 * shine;
  }
  float outside = max(0.0, d - 1.0);
  float glow = (1.0 - disc) * exp(-outside * outside * 60.0) * (0.35 + 0.65 * vHover);
  vec3 glowColor = uLight > 0.5 ? vec3(0.24, 0.21, 0.44) : mix(vec3(1.0, 0.72, 0.36), prism(vHue), 0.35);
  float alpha = (disc * min(1.0, body) + glow * 0.45) * vAlpha;
  outColor = vec4((color * disc * min(1.0, body) + glowColor * glow * 0.45) * vAlpha, alpha);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  console.warn("[fx] galaxy shader did not compile:", gl.getShaderInfoLog(shader));
  return null;
}

function link(gl, vertexSource, fragmentSource) {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  console.warn("[fx] galaxy program did not link:", gl.getProgramInfoLog(program));
  return null;
}

function Galaxy({ files, clients, thumbMap, getThumbKey, onOpen, onFail, children, cue }) {
  const sectionRef = useRef(null);
  const skyRef = useRef(null);
  const labelRef = useRef(null);
  const tier = useFxTier();
  const light = useThemeMode() === "light";
  const [hovered, setHovered] = useState(-1);
  // The arms come from the node list, so the warp waits for it (a NAS with no
  // nodes yet gets its three arms after a moment).
  const [ready, setReady] = useState(clients.length > 0);
  useEffect(() => {
    if (ready) return undefined;
    if (clients.length) {
      setReady(true);
      return undefined;
    }
    const timer = setTimeout(() => setReady(true), 1200);
    return () => clearTimeout(timer);
  }, [ready, clients.length]);

  const clientsKey = clients.map(c => `${c.id}:${c.status}`).join("|");
  // The file list is fetched again every few seconds as a new array, so the
  // galaxy rebuilds (and redraws) only when its content changes.
  const filesKey = useMemo(() => files.map(f => `${f.id}|${f.clientId}|${f.path}|${f.size}|${f.mimeType}|${f.createdAt}`).join("\n"), [files]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sortedMedia = useMemo(() => byNewest(files.filter(file => isMedia(file.mimeType))), [filesKey]);
  // Discs go to the newest pictures and videos that have a thumbnail or will
  // get one because their node is online; the rest would stay bubbles. Each
  // thumbnail that arrives only walks the sorted list to the first few.
  const media = useMemo(() => {
    const online = new Set(clients.filter(c => c.status === "online").map(c => c.id));
    const picked = [];
    for (const file of sortedMedia) {
      if (picked.length === MAX_DISCS) break;
      if (online.has(file.clientId) || thumbMap[getThumbKey(file)]?.url) picked.push(file);
    }
    return picked;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedMedia, clientsKey, thumbMap, getThumbKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const particles = useMemo(() => buildParticles(clients, files), [clientsKey, filesKey]);
  const discKey = media.map(getThumbKey).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const slots = useMemo(() => discSlots(media, particles.arms, particles.base), [discKey, particles]);
  const urls = slots.map(slot => thumbMap[getThumbKey(slot.file)]?.url || "");

  // Everything the frame loop reads, refreshed on each render.
  const live = useRef({});
  Object.assign(live.current, { tier, light, ready, particles, slots, urls, onOpen });

  useEffect(() => {
    const section = sectionRef.current;
    // A canvas of this mount's own, so its context can be let go on unmount
    // (and the development double mount gets a fresh one).
    const canvas = document.createElement("canvas");
    skyRef.current.appendChild(canvas);
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
    const particleProgram = gl && link(gl, PARTICLE_VS, PARTICLE_FS);
    const discProgram = gl && link(gl, DISC_VS, DISC_FS);
    if (!gl || !particleProgram || !discProgram) {
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
      onFail();
      return undefined;
    }
    const uniforms = program => {
      const cache = new Map();
      return name => {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name));
        return cache.get(name);
      };
    };
    const pu = uniforms(particleProgram);
    const du = uniforms(discProgram);

    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const instanced = (buffer, attributes, stride) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (let i = 0; i < attributes; i += 1) {
        gl.enableVertexAttribArray(1 + i);
        gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, stride * 4, i * 16);
        gl.vertexAttribDivisor(1 + i, 1);
      }
      gl.bindVertexArray(null);
      return vao;
    };
    const particleBuffer = gl.createBuffer();
    const discBuffer = gl.createBuffer();
    const particleVao = instanced(particleBuffer, 3, 12);
    const discVao = instanced(discBuffer, 2, 8);
    const discData = new Float32Array(MAX_DISCS * 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, discBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, discData.byteLength, gl.DYNAMIC_DRAW);

    const atlas = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TILE * GRID[0], TILE * GRID[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const scratch = document.createElement("canvas");
    scratch.width = TILE;
    scratch.height = TILE;
    const scratchContext = scratch.getContext("2d");

    let alive = true;
    let raf = 0;
    let timer = 0;
    let onScreen = true;
    let resting = false;
    let restTimer = 0;
    let woken = 0;
    let uploaded = null;
    let lastFrame = performance.now();
    let clock = 0;
    let introStart = null;
    const view = { width: 1, height: 1, dpr: 1, cx: 0, cy: 0, scale: 1 };
    const tilt = [PITCH, 0];
    const tiltGoal = [PITCH, 0];
    const pointer = { x: -1e5, y: -1e5, strength: 0, goal: 0 };
    const tiles = new Array(MAX_DISCS).fill("");
    const tileReady = new Array(MAX_DISCS).fill(false);
    const born = new Map();
    let placed = [];
    let hoverIndex = -1;

    const animated = () => live.current.tier === "full";
    const restPitch = () => (view.width < 700 ? 0.86 : PITCH);
    const running = () => alive && animated() && onScreen && !document.hidden && !resting;

    const resize = () => {
      const rect = section.getBoundingClientRect();
      view.dpr = Math.min(animated() ? 1.5 : 1.25, window.devicePixelRatio || 1);
      view.width = Math.max(1, rect.width);
      view.height = Math.max(1, rect.height);
      // On a phone the ring is wider than the screen, so it rounds the greeting
      // above and below instead of running through it.
      const narrow = view.width < 700;
      view.scale = narrow ? Math.min(view.width * 1.25, view.height) : Math.min(view.width * 0.52, view.height * 1.02);
      view.cx = view.width / 2;
      view.cy = view.height / 2;
      tilt[0] = tiltGoal[0] = restPitch();
      canvas.width = Math.round(view.width * view.dpr);
      canvas.height = Math.round(view.height * view.dpr);
    };

    // Thumbnails go into the atlas as they arrive: one tile per disc slot.
    const loadTiles = () => {
      const { urls: wanted } = live.current;
      wanted.forEach((url, index) => {
        if (index >= MAX_DISCS || tiles[index] === url) return;
        tiles[index] = url;
        tileReady[index] = false;
        if (!url) return;
        const image = new Image();
        image.decoding = "async";
        image.onload = () => {
          if (!alive || tiles[index] !== url) return;
          const side = Math.min(image.naturalWidth, image.naturalHeight) || 1;
          scratchContext.clearRect(0, 0, TILE, TILE);
          scratchContext.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, TILE, TILE);
          gl.bindTexture(gl.TEXTURE_2D, atlas);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, (index % GRID[0]) * TILE, Math.floor(index / GRID[0]) * TILE, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
          gl.generateMipmap(gl.TEXTURE_2D);
          tileReady[index] = true;
          kick();
        };
        image.src = url;
      });
    };

    const draw = now => {
      const { particles, slots, light: isLight } = live.current;
      if (uploaded !== particles) {
        gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, particles.data, gl.STATIC_DRAW);
        uploaded = particles;
      }
      const intro = animated() ? (introStart === null ? 0 : Math.min(1, (now - introStart) / INTRO_MS)) : 1;
      const spin = (clock / TURN_SECONDS) * Math.PI * 2;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);

      gl.useProgram(particleProgram);
      gl.blendFunc(gl.ONE, isLight ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE);
      gl.uniform2f(pu("uRes"), view.width, view.height);
      gl.uniform2f(pu("uCenter"), view.cx, view.cy);
      gl.uniform1f(pu("uScale"), view.scale);
      gl.uniform1f(pu("uSpin"), spin);
      gl.uniform1f(pu("uTime"), clock);
      gl.uniform2f(pu("uTilt"), tilt[0], tilt[1]);
      gl.uniform1f(pu("uIntro"), intro);
      gl.uniform3f(pu("uPointer"), pointer.x, pointer.y, pointer.strength);
      gl.uniform1f(pu("uDpr"), view.dpr);
      gl.uniform1f(pu("uLight"), isLight ? 1 : 0);
      gl.bindVertexArray(particleVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, particles.count);

      // Discs, far ones first; their screen spots are kept for hovering. Each
      // pops in once: after the warp, or when its file is new while the
      // galaxy turns (straight away while it rests).
      placed = slots.map((slot, index) => {
        const at = project(slot.r, slot.theta, 0, spin, tilt, view);
        if (!born.has(slot.key)) {
          born.set(slot.key, running() ? Math.max(now, (introStart ?? now) + INTRO_MS * 0.45) + index * 35 : -Infinity);
        }
        const pop = Math.min(1, Math.max(0, (now - born.get(slot.key)) / 550));
        const grow = pop >= 1 ? 1 : 1 + 2.7 * Math.pow(pop - 1, 3) + 1.7 * Math.pow(pop - 1, 2);
        const size = slot.size * at.persp * (view.scale / 640) * Math.max(0.3, grow) * (index === hoverIndex ? 1.16 : 1);
        return { index, x: at.x, y: at.y, size, depth: at.depth, alpha: pop };
      }).filter(item => item.alpha > 0).sort((a, b) => b.depth - a.depth);
      if (placed.length) {
        placed.forEach((item, i) => {
          discData.set([item.x, item.y, item.size, tileReady[item.index] ? item.index : -1, item.index === hoverIndex ? 1 : 0, item.alpha, slots[item.index].hue, 0], i * 8);
        });
        gl.useProgram(discProgram);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform2f(du("uRes"), view.width, view.height);
        gl.uniform2f(du("uGrid"), GRID[0], GRID[1]);
        gl.uniform1f(du("uLight"), isLight ? 1 : 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, atlas);
        gl.uniform1i(du("uAtlas"), 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, discBuffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, discData, 0, placed.length * 8);
        gl.bindVertexArray(discVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, placed.length);
      }
      gl.bindVertexArray(null);
    };

    // The disc under the pointer, front ones first.
    const hitTest = () => {
      let found = -1;
      if (animated() && pointer.goal > 0) {
        for (let i = placed.length - 1; i >= 0; i -= 1) {
          const item = placed[i];
          if (item.alpha >= 1 && Math.hypot(pointer.x - item.x, pointer.y - item.y) <= item.size / 2) {
            found = item.index;
            break;
          }
        }
      }
      if (found !== hoverIndex) {
        hoverIndex = found;
        section.style.cursor = found >= 0 && live.current.onOpen ? "pointer" : "";
        setHovered(found);
      }
      const label = labelRef.current;
      const item = placed.find(entry => entry.index === hoverIndex);
      if (label && item) {
        label.style.transform = `translate(${Math.round(item.x)}px, ${Math.round(item.y - item.size / 2 - 10)}px) translate(-50%, -100%)`;
      }
    };

    const frame = now => {
      raf = 0;
      // Nothing until the nodes are in; the refresh then kicks the warp off.
      if (!alive || !live.current.ready) return;
      const dt = Math.min(0.1, (now - lastFrame) / 1000);
      lastFrame = now;
      if (running()) {
        clock += dt;
        if (introStart === null) introStart = now;
      }
      const ease = 1 - Math.exp(-dt * 5);
      tilt[0] += (tiltGoal[0] - tilt[0]) * ease;
      tilt[1] += (tiltGoal[1] - tilt[1]) * ease;
      pointer.strength += (pointer.goal - pointer.strength) * ease;
      draw(now);
      hitTest();
      if (!running()) return;
      const warping = introStart !== null && now - introStart < INTRO_MS + 200;
      const gap = warping ? 0 : 1000 / 30;
      if (gap > 6) {
        timer = setTimeout(() => {
          timer = 0;
          if (alive && !raf) raf = requestAnimationFrame(frame);
        }, gap - 6);
      } else {
        raf = requestAnimationFrame(frame);
      }
    };
    function kick() {
      if (!alive || raf || timer) return;
      lastFrame = performance.now();
      raf = requestAnimationFrame(frame);
    }

    const rest = () => {
      resting = true;
    };
    const wake = () => {
      const now = Date.now();
      if (now - woken < 1000) return;
      woken = now;
      clearTimeout(restTimer);
      restTimer = setTimeout(rest, REST_AFTER_MS);
      if (resting) {
        resting = false;
        kick();
      }
    };
    // The pointer tilts the galaxy and lights the stars near it, only while it turns.
    const onPointerMove = event => {
      if (!animated()) return;
      const rect = section.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.goal = 1;
      tiltGoal[0] = restPitch() + (pointer.y / view.height - 0.5) * 0.14;
      tiltGoal[1] = (pointer.x / view.width - 0.5) * 0.2;
      kick();
    };
    const onPointerLeave = () => {
      if (!animated()) return;
      pointer.goal = 0;
      tiltGoal[0] = restPitch();
      tiltGoal[1] = 0;
      kick();
    };
    const onClick = event => {
      if (hoverIndex < 0 || event.target.closest(".mvCenter, .mvCue")) return;
      const slot = live.current.slots[hoverIndex];
      if (slot) live.current.onOpen?.(slot.file);
    };
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    const onLost = event => {
      event.preventDefault();
      alive = false;
      onFail();
    };

    resize();
    loadTiles();
    wake();
    const resizeObserver = new ResizeObserver(() => {
      resize();
      kick();
    });
    resizeObserver.observe(section);
    const intersection = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      if (onScreen) kick();
    });
    intersection.observe(section);
    WAKE_EVENTS.forEach(type => window.addEventListener(type, wake, { passive: true, capture: true }));
    section.addEventListener("pointermove", onPointerMove);
    section.addEventListener("pointerleave", onPointerLeave);
    section.addEventListener("click", onClick);
    document.addEventListener("visibilitychange", onVisibility);
    canvas.addEventListener("webglcontextlost", onLost);
    live.current.refresh = () => {
      // Still again (reduced motion turned on): no tilt or glow left from the pointer.
      if (!animated()) {
        pointer.goal = pointer.strength = 0;
        tilt[0] = tiltGoal[0] = restPitch();
        tilt[1] = tiltGoal[1] = 0;
      }
      loadTiles();
      kick();
    };
    kick();
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      clearTimeout(restTimer);
      resizeObserver.disconnect();
      intersection.disconnect();
      WAKE_EVENTS.forEach(type => window.removeEventListener(type, wake, { capture: true }));
      section.removeEventListener("pointermove", onPointerMove);
      section.removeEventListener("pointerleave", onPointerLeave);
      section.removeEventListener("click", onClick);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      section.style.cursor = "";
      gl.deleteBuffer(corners);
      gl.deleteBuffer(particleBuffer);
      gl.deleteBuffer(discBuffer);
      gl.deleteVertexArray(particleVao);
      gl.deleteVertexArray(discVao);
      gl.deleteTexture(atlas);
      gl.deleteProgram(particleProgram);
      gl.deleteProgram(discProgram);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    };
    // The loop reads props through `live`; it is set up once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New data, thumbnails, theme or tier, or the nodes arriving: redraw (and
  // load any new tiles).
  const urlsKey = urls.join("\n");
  useEffect(() => {
    live.current.refresh?.();
  }, [particles, slots, urlsKey, light, tier, ready]);

  const hoveredFile = hovered >= 0 ? slots[hovered]?.file : null;
  return (
    <section ref={sectionRef} className="mvHero mgHero">
      <div ref={skyRef} className="mvVortex mgSky" aria-hidden="true" />
      <div className="mvCenter">{children}</div>
      <div ref={labelRef} className="mgLabel" hidden={!hoveredFile}>{hoveredFile?.name || ""}</div>
      {cue}
    </section>
  );
}

export default function MediaGalaxy({ files = [], clients = [], thumbMap = {}, getThumbKey, onOpen, children, cue = null }) {
  const [failed, setFailed] = useState(false);
  const webgl = useMemo(() => supportsWebGL2(), []);
  const vortex = <MediaVortex files={files} thumbMap={thumbMap} getThumbKey={getThumbKey} cue={cue}>{children}</MediaVortex>;
  if (!webgl || failed) {
    return vortex;
  }
  // A galaxy that throws while rendering gives way to the vortex as well.
  return (
    <ErrorBoundary name="galaxy" fallback={vortex}>
      <Galaxy files={files} clients={clients} thumbMap={thumbMap} getThumbKey={getThumbKey} onOpen={onOpen} onFail={() => setFailed(true)} cue={cue}>{children}</Galaxy>
    </ErrorBoundary>
  );
}
