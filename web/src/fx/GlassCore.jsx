import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, Lightformer, RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { useThemeMode } from "./env";

/*
 * Glass relay core (recent.design ticqkv8 Tactile WebGL Slider and 8r9hgol
 * Rolling Dial). A clear glass cube refracts a serif numeral and the prism
 * halo behind it, inside ticked dial rings. The halo leaves the centre dark
 * so the numeral reads; the glass bends the ring into its edges. Drag to turn the glass; it
 * settles back when let go. When the value changes, the glass rolls a
 * quarter turn, the digits change mid-roll and the outer ring steps.
 * frameloop="demand": after the entry animation nothing renders until the
 * value changes or someone drags. Loaded lazily (three.js) by RelayCore.
 */

const AMBER = "#ffb347";
const AMBER_INK = "#b8640a";
const CYAN = "#5ee7ff";
const CYAN_INK = "#0a8fb0";
const BASE = { dark: "#0b0c12", light: "#e8e9ef" };
const DIGIT_FONT = '400 300px "Instrument Serif", Georgia, serif';
const HALO = {
  dark: ["#5ee7ff", "#b98cff", "#ff5fd2", "#ffb347", "#5ee7ff"],
  light: ["#00a3c4", "#8b5cf6", "#e0399f", "#d98a00", "#00a3c4"]
};
const REST_X = -0.16;
const REST_Y = 0.3;

function paintDigits(canvas, text, light) {
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.fillStyle = light ? "#fff" : "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.font = DIGIT_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const metrics = ctx.measureText(text);
  const ascent = metrics.actualBoundingBoxAscent || 175;
  const descent = metrics.actualBoundingBoxDescent || 0;
  ctx.shadowColor = light ? "rgba(120, 80, 220, 0.45)" : "rgba(255, 179, 71, 0.85)";
  ctx.shadowBlur = 26;
  ctx.fillStyle = light ? "#2a1f45" : "#fff4e2";
  ctx.fillText(text, width / 2, (height + ascent - descent) / 2);
}

function makeBackdropTexture(light) {
  const width = 1024;
  const height = 640;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = light ? BASE.light : BASE.dark;
  ctx.fillRect(0, 0, width, height);
  // A conic sweep of the brand colours, cut down to a ring just outside the cube.
  const halo = Object.assign(document.createElement("canvas"), { width, height });
  const h = halo.getContext("2d");
  const sweep = h.createConicGradient(-Math.PI / 2, width / 2, height / 2);
  const stops = light ? HALO.light : HALO.dark;
  stops.forEach((color, index) => sweep.addColorStop(index / (stops.length - 1), color));
  h.fillStyle = sweep;
  h.fillRect(0, 0, width, height);
  const ring = h.createRadialGradient(width / 2, height / 2, 90, width / 2, height / 2, 300);
  ring.addColorStop(0, "rgba(0, 0, 0, 0)");
  ring.addColorStop(0.34, "rgba(0, 0, 0, 0.95)");
  ring.addColorStop(0.56, "rgba(0, 0, 0, 0.45)");
  ring.addColorStop(1, "rgba(0, 0, 0, 0)");
  h.globalCompositeOperation = "destination-in";
  h.fillStyle = ring;
  h.fillRect(0, 0, width, height);
  ctx.globalAlpha = light ? 0.5 : 0.8;
  ctx.drawImage(halo, 0, 0);
  ctx.globalAlpha = 1;
  // A dim violet core, so the glass reads as tinted glass rather than a black block.
  const core = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, 170);
  core.addColorStop(0, light ? "rgba(255, 255, 255, 0.85)" : "rgba(150, 110, 255, 0.32)");
  core.addColorStop(1, light ? "rgba(255, 255, 255, 0)" : "rgba(150, 110, 255, 0)");
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = light ? "rgba(40, 30, 80, 0.14)" : "rgba(255, 255, 255, 0.09)";
  ctx.lineWidth = 2;
  for (const radius of [150, 230]) {
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function Ticks({ radius, count, length, color }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const matrix = new THREE.Matrix4();
    const holder = new THREE.Object3D();
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2;
      const long = i % 6 === 0;
      holder.position.set(Math.sin(angle) * radius, Math.cos(angle) * radius, 0);
      holder.rotation.set(0, 0, -angle);
      holder.scale.set(1, long ? 1.8 : 1, 1);
      holder.updateMatrix();
      matrix.copy(holder.matrix);
      ref.current.setMatrixAt(i, matrix);
    }
    ref.current.instanceMatrix.needsUpdate = true;
  }, [radius, count]);
  return (
    <instancedMesh ref={ref} args={[null, null, count]}>
      <boxGeometry args={[0.012, length, 0.004]} />
      <meshBasicMaterial color={color} transparent opacity={0.7} toneMapped={false} />
    </instancedMesh>
  );
}

function Core({ value, motion, light }) {
  const glass = useRef(null);
  const outer = useRef(null);
  const inner = useRef(null);
  const digitCanvas = useMemo(() => Object.assign(document.createElement("canvas"), { width: 512, height: 320 }), []);
  const digitTexture = useMemo(() => {
    const texture = new THREE.CanvasTexture(digitCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }, [digitCanvas]);
  const backdropTexture = useMemo(() => makeBackdropTexture(light), [light]);
  useEffect(() => () => digitTexture.dispose(), [digitTexture]);
  useEffect(() => () => backdropTexture.dispose(), [backdropTexture]);

  // Repaint the numeral when the theme flips or the serif finishes loading.
  useEffect(() => {
    const m = motion.current;
    const repaint = () => {
      if (m.text === null) return;
      paintDigits(digitCanvas, m.text, light);
      digitTexture.needsUpdate = true;
      m.invalidate?.();
    };
    repaint();
    let live = true;
    document.fonts?.load(DIGIT_FONT).then(() => { if (live) repaint(); }).catch(() => {});
    return () => { live = false; };
  }, [light, motion, digitCanvas, digitTexture]);

  useEffect(() => {
    const text = String(value).slice(-2);
    const m = motion.current;
    if (m.text === null) {
      paintDigits(digitCanvas, text, light);
      digitTexture.needsUpdate = true;
      m.text = text;
    } else if (text !== m.text) {
      m.pending = text;
      m.rollTo += Math.PI / 2;
      m.ringTo -= Math.PI / 6;
    }
    m.invalidate?.();
  }, [value, motion, digitCanvas, digitTexture]);

  useFrame((_, delta) => {
    const m = motion.current;
    const dt = Math.min(delta, 0.05);
    let busy = m.holding;
    if (m.intro < 1) {
      m.intro = Math.min(1, m.intro + dt / 1.2);
      busy = true;
    }
    for (const [key, target, rate] of [["roll", "rollTo", 6], ["ring", "ringTo", 4]]) {
      const gap = m[target] - m[key];
      if (Math.abs(gap) > 1e-4) {
        m[key] += gap * Math.min(1, dt * rate);
        busy = true;
      } else {
        m[key] = m[target];
      }
    }
    if (!m.holding) {
      m.dragX *= Math.max(0, 1 - dt * 5);
      m.dragY *= Math.max(0, 1 - dt * 5);
      if (Math.abs(m.dragX) + Math.abs(m.dragY) > 1e-3) busy = true;
    }
    if (m.pending && Math.abs(m.rollTo - m.roll) < Math.PI / 4) {
      paintDigits(digitCanvas, m.pending, light);
      digitTexture.needsUpdate = true;
      m.text = m.pending;
      m.pending = null;
    }
    const intro = 1 - (1 - m.intro) ** 3;
    glass.current.rotation.set(REST_X + m.roll + m.dragY, REST_Y + m.dragX + (1 - intro) * 2.4, 0.06);
    glass.current.scale.setScalar(0.55 + 0.45 * intro);
    outer.current.rotation.z = m.ring + (1 - intro) * 1.6;
    inner.current.rotation.z = -m.ring * 0.5 - (1 - intro) * 0.9;
    if (busy) m.invalidate?.();
  });

  return (
    <>
      <mesh position={[0, 0, -2.6]}>
        <planeGeometry args={[12, 7.5]} />
        <meshBasicMaterial map={backdropTexture} toneMapped={false} />
      </mesh>
      {/* Blended but opaque-sorted, so it lands in the transmission buffer and the glass refracts it.
          Remounted per theme: premultipliedAlpha changes the shader. */}
      <mesh key={light ? "ink" : "light"} position={[0, 0, 0]}>
        <planeGeometry args={[1.2, 0.75]} />
        <meshBasicMaterial
          map={digitTexture}
          blending={light ? THREE.MultiplyBlending : THREE.AdditiveBlending}
          premultipliedAlpha={light}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <RoundedBox ref={glass} args={[1.5, 1.5, 1.5]} radius={0.14} smoothness={5}>
        <meshPhysicalMaterial
          transmission={1}
          thickness={1.2}
          roughness={0.08}
          ior={1.45}
          dispersion={0.25}
          color={light ? "#ffffff" : "#f4f0ff"}
          attenuationColor={light ? "#e6dcff" : "#cdbdff"}
          attenuationDistance={5}
          clearcoat={1}
          clearcoatRoughness={0.05}
          iridescence={0.55}
          iridescenceIOR={1.3}
          iridescenceThicknessRange={[120, 420]}
          envMapIntensity={1.6}
        />
      </RoundedBox>
      <group ref={outer}>
        <mesh>
          <torusGeometry args={[1.66, 0.006, 8, 180]} />
          <meshBasicMaterial color={light ? AMBER_INK : AMBER} transparent opacity={0.55} toneMapped={false} />
        </mesh>
        <Ticks radius={1.76} count={72} length={0.07} color={light ? AMBER_INK : AMBER} />
      </group>
      <group ref={inner}>
        <mesh>
          <torusGeometry args={[1.38, 0.004, 6, 160, Math.PI * 1.55]} />
          <meshBasicMaterial color={light ? CYAN_INK : CYAN} transparent opacity={0.45} toneMapped={false} />
        </mesh>
      </group>
      <mesh position={[0, 1.93, 0]} rotation={[0, 0, Math.PI]}>
        <coneGeometry args={[0.06, 0.12, 3]} />
        <meshBasicMaterial color={light ? AMBER_INK : AMBER} toneMapped={false} />
      </mesh>
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={1.5} position={[0, 3, 2]} scale={[8, 2, 1]} color="#ffffff" />
        <Lightformer form="rect" intensity={2} position={[-4, 0, 1]} rotation-y={Math.PI / 2} scale={[4, 2, 1]} color={AMBER} />
        <Lightformer form="ring" intensity={2.4} position={[3, 1.5, -2]} scale={1.5} color="#ff5fd2" />
      </Environment>
    </>
  );
}

export default function GlassCore({ value = 0, label }) {
  const light = useThemeMode() === "light";
  const motion = useRef({ intro: 0, roll: 0, rollTo: 0, ring: 0, ringTo: 0, dragX: 0, dragY: 0, holding: false, text: null, pending: null, invalidate: null, x: 0, y: 0 });

  const handlePointerDown = event => {
    const m = motion.current;
    m.holding = true;
    m.x = event.clientX;
    m.y = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
    m.invalidate?.();
  };
  const handlePointerMove = event => {
    const m = motion.current;
    if (!m.holding) return;
    m.dragX = Math.max(-1.4, Math.min(1.4, m.dragX + (event.clientX - m.x) * 0.012));
    m.dragY = Math.max(-1.4, Math.min(1.4, m.dragY + (event.clientY - m.y) * 0.012));
    m.x = event.clientX;
    m.y = event.clientY;
    m.invalidate?.();
  };
  const release = () => {
    motion.current.holding = false;
    motion.current.invalidate?.();
  };

  return (
    <div
      className="fxGlassCore"
      role="img"
      aria-label={label}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <Canvas
        frameloop="demand"
        dpr={[1, 2]}
        camera={{ position: [0, 0, 7], fov: 30 }}
        gl={{ antialias: true, alpha: false, powerPreference: "low-power" }}
        onCreated={state => { motion.current.invalidate = state.invalidate; state.invalidate(); }}
      >
        <color attach="background" args={[light ? BASE.light : BASE.dark]} />
        <Core value={value} motion={motion} light={light} />
      </Canvas>
    </div>
  );
}
