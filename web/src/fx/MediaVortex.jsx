import { useEffect, useMemo, useRef, useState } from "react";
import { useFxTier } from "./env";

/*
 * The first screen of 指挥中心 where WebGL2 is missing, in place of the
 * galaxy (fx/MediaGalaxy); after N233's agency hero on recent.design:
 * the newest pictures and videos on the NAS as discs on a tilted spiral that
 * turns slowly, iridescent streaks riding its rim, a calm greeting in the
 * middle. Slots without a thumbnail yet hold prism glass and fill as
 * thumbnails arrive, without the others moving. CSS 3D only: one rotation on
 * the ring, the discs counter-rotate to stay upright. Each turning disc costs
 * style work on every frame the page draws, so the vortex rests while off
 * screen and after 20 s without input, and turns again on the next move or
 * key. On the lite tier (phones, data saver, few cores) only the streaks turn;
 * still under reduced motion.
 */
const SLOTS = 28;
const TURN = 480;          // degrees the spiral sweeps from the inner disc to the outer one
const R_IN = 270;          // px, clears the greeting
const R_OUT = 600;
const STREAKS = [
  { r: 690, a: 18, len: 220 },
  { r: 560, a: 152, len: 160 },
  { r: 440, a: 262, len: 130 }
];

// Fixed geometry: each slot's place on the spiral, its size, and a glass hue.
const GEOMETRY = Array.from({ length: SLOTS }, (_, i) => {
  const t = i / (SLOTS - 1);
  const jitter = ((i * 37) % 11) - 5;
  const angle = t * TURN + jitter * 2;
  const radius = R_IN + (R_OUT - R_IN) * Math.pow(t, 0.9) + jitter * 4;
  const rad = (angle * Math.PI) / 180;
  return {
    x: Math.round(radius * Math.cos(rad)),
    y: Math.round(radius * Math.sin(rad)),
    size: Math.round(30 + 70 * Math.pow(t, 1.15) + (i % 3) * 4),
    hue: (i * 53) % 360
  };
});
// Thumbnails go to the middle of the spiral first: big discs that stay in
// frame. The outermost ones drift into the faded edges, the innermost are small.
const FILL_ORDER = GEOMETRY.map((g, i) => i).sort((a, b) => Math.abs(a / (SLOTS - 1) - 0.62) - Math.abs(b / (SLOTS - 1) - 0.62));

const isMedia = mime => /^(image|video)\//.test(String(mime || ""));
const REST_AFTER_MS = 20000;
const WAKE_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "scroll"];

export default function MediaVortex({ files = [], thumbMap = {}, getThumbKey, children, cue = null }) {
  const rootRef = useRef(null);
  const slotsRef = useRef(Array(SLOTS).fill(null));
  const [offscreen, setOffscreen] = useState(false);
  const [resting, setResting] = useState(false);
  const lite = useFxTier() === "lite";

  const media = useMemo(() => files
    .filter(file => isMedia(file.mimeType))
    .sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0)), [files]);
  // Newest media with a thumbnail; a slot keeps its file while the file is still among them.
  const discs = useMemo(() => {
    const ready = [];
    for (const file of media) {
      if (thumbMap[getThumbKey(file)]?.url) ready.push(file);
      if (ready.length === SLOTS) break;
    }
    const byKey = new Map(ready.map(file => [getThumbKey(file), file]));
    const slots = slotsRef.current.map(key => (key && byKey.has(key) ? key : null));
    const placed = new Set(slots.filter(Boolean));
    const waiting = ready.map(file => getThumbKey(file)).filter(key => !placed.has(key));
    for (const index of FILL_ORDER) {
      if (!slots[index] && waiting.length) slots[index] = waiting.shift();
    }
    slotsRef.current = slots;
    return slots.map(key => (key ? { key, src: thumbMap[key].url } : null));
  }, [media, thumbMap, getThumbKey]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setOffscreen(!entry.isIntersecting), { threshold: 0 });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let timer = 0;
    let woken = 0;
    const wake = () => {
      const now = Date.now();
      if (now - woken < 1000) return;
      woken = now;
      clearTimeout(timer);
      setResting(false);
      timer = setTimeout(() => setResting(true), REST_AFTER_MS);
    };
    wake();
    WAKE_EVENTS.forEach(type => window.addEventListener(type, wake, { passive: true, capture: true }));
    return () => {
      clearTimeout(timer);
      WAKE_EVENTS.forEach(type => window.removeEventListener(type, wake, { capture: true }));
    };
  }, []);

  return (
    <section ref={rootRef} className={`mvHero${lite ? " lite" : ""}${offscreen || resting ? " paused" : ""}`}>
      <div className="mvVortex" aria-hidden="true">
        <div className="mvTilt">
          <div className="mvSpin">
            {GEOMETRY.map((g, i) => (
              <span key={i} className="mvSlot" style={{ transform: `translate(${g.x}px, ${g.y}px)` }}>
                <span className={`mvFace${discs[i] ? "" : " glass"}`} style={{ "--s": `${g.size}px`, "--h": g.hue, "--i": i }}>
                  {discs[i] ? <img src={discs[i].src} alt="" draggable="false" decoding="async" /> : null}
                </span>
              </span>
            ))}
          </div>
        </div>
        {/* The streaks ride the same tilted ring in a 3D scene of their own, so
            turning them leaves the discs' scene alone (and it costs one layer, not 31). */}
        <div className="mvTilt">
          <div className="mvSpin fast">
            {STREAKS.map((s, i) => {
              const rad = (s.a * Math.PI) / 180;
              return <i key={i} className="mvStreak" style={{ "--len": `${s.len}px`, transform: `translate(${Math.round(s.r * Math.cos(rad))}px, ${Math.round(s.r * Math.sin(rad))}px) rotate(${s.a + 90}deg)` }} />;
            })}
          </div>
        </div>
      </div>
      <div className="mvCenter">{children}</div>
      {cue}
    </section>
  );
}
