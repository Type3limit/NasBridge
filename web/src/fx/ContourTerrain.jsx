import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clamp, easeOutCubic, hashString, prefersReducedMotion, seededRandom, useThemeMode } from "./env";

/*
 * Storage terrain (recent.design 0b15gj9, Interactive Terrain Sculpting).
 *
 * Every storage node raises a hill: online nodes stand tall, offline ones sink
 * to a mound, and a node holding a bigger share of the files spreads wider.
 * Contours come from marching squares and are lifted by their height into an
 * oblique view, so the rings stack into a translucent mountain. Pins are real
 * buttons: drag one to move its hill (remembered per browser), click or press
 * Enter to open the node list. The terrain rises once on entry and then holds
 * still until the data or a drag changes it. Contours run through the prism
 * colours from the valleys (cyan, violet) to the peaks (amber), deeper inks in
 * the light theme.
 */

const PIN_KEY = "nas_terrain_pins_v1";
const GX = 120;
const GY = 64;
const LEVELS = 18;
const GROW_MS = 1400;
const GROUND = 0.3;
const DEPTH = 0.56;
const LIFT = 0.36;
const AREA = { minX: 0.08, maxX: 0.95, minY: 0.3, maxY: 0.72 };

function loadPins() {
  try {
    return JSON.parse(localStorage.getItem(PIN_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function savePins(pins) {
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(pins));
  } catch {
    /* private storage */
  }
}

// First visit: hills step up a diagonal on the right, clear of the headline.
function defaultSpot(id, index, total) {
  const random = seededRandom(hashString(id));
  const lane = total > 1 ? index / (total - 1) : 0.5;
  return {
    x: clamp(0.62 + 0.3 * lane + (random() - 0.5) * 0.05, AREA.minX, AREA.maxX),
    y: clamp(0.64 - 0.26 * lane + (random() - 0.5) * 0.06, AREA.minY, AREA.maxY)
  };
}

function project(u, v, z, width, height, lift) {
  const spread = 0.8 + 0.2 * v;
  return [
    width * (0.5 + (u - 0.5) * 0.98 * spread),
    height * (GROUND + DEPTH * v) - z * height * LIFT * lift
  ];
}

function buildField(hills, aspect) {
  const field = new Float32Array((GX + 1) * (GY + 1));
  for (let j = 0; j <= GY; j += 1) {
    const y = j / GY;
    for (let i = 0; i <= GX; i += 1) {
      const x = i / GX;
      let h = 0.05
        + 0.035 * Math.sin(x * 7.1 + 1.3) * Math.sin(y * 5.3 + 0.4)
        + 0.025 * Math.sin(x * 13.7 + y * 4.1 + 2.2)
        + 0.018 * Math.sin(x * 3.1 - y * 11.3 + 0.9);
      for (const hill of hills) {
        const dx = (x - hill.x) * aspect;
        const dy = y - hill.y;
        h += hill.height * Math.exp(-(dx * dx + dy * dy) / (2 * hill.spread * hill.spread));
      }
      field[j * (GX + 1) + i] = h;
    }
  }
  return field;
}

function sampleField(field, x, y) {
  const i = clamp(Math.round(x * GX), 0, GX);
  const j = clamp(Math.round(y * GY), 0, GY);
  return field[j * (GX + 1) + i];
}

// Marching squares for one level. Corners: a top-left (8), b top-right (4),
// c bottom-right (2), d bottom-left (1). Saddles split into two segments.
function traceLevel(field, level, emit) {
  const stride = GX + 1;
  for (let j = 0; j < GY; j += 1) {
    for (let i = 0; i < GX; i += 1) {
      const a = field[j * stride + i];
      const b = field[j * stride + i + 1];
      const c = field[(j + 1) * stride + i + 1];
      const d = field[(j + 1) * stride + i];
      const code = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const top = () => [i + (level - a) / (b - a), j];
      const right = () => [i + 1, j + (level - b) / (c - b)];
      const bottom = () => [i + (level - d) / (c - d), j + 1];
      const left = () => [i, j + (level - a) / (d - a)];
      switch (code) {
        case 1: case 14: emit(left(), bottom()); break;
        case 2: case 13: emit(bottom(), right()); break;
        case 3: case 12: emit(left(), right()); break;
        case 4: case 11: emit(top(), right()); break;
        case 5: emit(left(), top()); emit(bottom(), right()); break;
        case 6: case 9: emit(top(), bottom()); break;
        case 7: case 8: emit(left(), top()); break;
        case 10: emit(left(), bottom()); emit(top(), right()); break;
        default: break;
      }
    }
  }
}

const STOPS = {
  dark: [[94, 231, 255], [185, 140, 255], [255, 95, 210], [255, 179, 71]],
  light: [[0, 132, 164], [112, 74, 224], [196, 44, 134], [184, 100, 0]]
};
function stopColor(stops, t) {
  const x = clamp(t, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  return stops[i].map((value, c) => Math.round(value + (stops[i + 1][c] - value) * f));
}

function drawTerrain(ctx, field, width, height, lift, dpr, light) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  ctx.lineWidth = 1;
  ctx.strokeStyle = light ? "rgba(18, 20, 40, 0.07)" : "rgba(200, 210, 255, 0.06)";
  ctx.beginPath();
  for (let k = 0; k <= 10; k += 1) {
    const [x0, y0] = project(0, k / 10, 0, width, height, lift);
    const [x1, y1] = project(1, k / 10, 0, width, height, lift);
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  for (let k = 0; k <= 16; k += 1) {
    const [x0, y0] = project(k / 16, 0, 0, width, height, lift);
    const [x1, y1] = project(k / 16, 1, 0, width, height, lift);
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();

  let peak = 0;
  for (const value of field) peak = Math.max(peak, value);
  const ceiling = Math.max(0.5, peak);
  for (let k = 1; k < LEVELS; k += 1) {
    const level = (k / LEVELS) * ceiling;
    const isIndex = k % 4 === 0;
    const [r, g, b] = stopColor(light ? STOPS.light : STOPS.dark, k / LEVELS);
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${isIndex ? 0.95 : (light ? 0.22 : 0.16) + 0.5 * (k / LEVELS)})`;
    ctx.lineWidth = isIndex ? 1.6 : 1;
    ctx.beginPath();
    traceLevel(field, level, (from, to) => {
      const [ax, ay] = project(from[0] / GX, from[1] / GY, level, width, height, lift);
      const [bx, by] = project(to[0] / GX, to[1] / GY, level, width, height, lift);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    });
    ctx.stroke();
  }
}

export default function ContourTerrain({ nodes = [], className = "", onSelect }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const liftRef = useRef(prefersReducedMotion() ? 1 : 0);
  const dragRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [spots, setSpots] = useState(loadPins);
  // The hills rise the first time the terrain comes into view (it sits below the fold now).
  const [seen, setSeen] = useState(() => liftRef.current >= 1);
  const light = useThemeMode() === "light";
  const spotsRef = useRef(spots);
  spotsRef.current = spots;

  useLayoutEffect(() => {
    const node = wrapRef.current;
    const measure = () => {
      const box = node.getBoundingClientRect();
      setSize(prev => (prev.width === Math.round(box.width) && prev.height === Math.round(box.height)
        ? prev
        : { width: Math.round(box.width), height: Math.round(box.height) }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const hills = useMemo(() => nodes.map((node, index) => {
    const spot = spots[node.id] || defaultSpot(node.id, index, nodes.length);
    const share = clamp(node.share || 0, 0, 1);
    return {
      ...node,
      x: spot.x,
      y: spot.y,
      height: node.online ? 0.52 + 0.34 * share : 0.16,
      spread: 0.1 + 0.08 * share
    };
  }), [nodes, spots]);

  const aspect = size.height ? (0.98 * size.width) / (DEPTH * size.height) : 1;
  const field = useMemo(() => buildField(hills, aspect), [hills, aspect]);

  // Names of nearby hills can collide (a phone-width terrain, or pins dragged
  // close together): a label that would cover one to its left is raised above
  // it on a longer stem (--lift, read by .fxPinStem), but never past the top
  // of the terrain, where it would be clipped or cover the page above.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const settle = () => {
      const ceiling = wrap.getBoundingClientRect().top + 4;
      const boxes = [...wrap.querySelectorAll(".fxPin")].map(pin => {
        const lift = parseFloat(pin.style.getPropertyValue("--lift")) || 0;
        const box = pin.querySelector(".fxPinLabel").getBoundingClientRect();
        return { pin, left: box.left, right: box.right, top: box.top + lift, bottom: box.bottom + lift, lift: 0 };
      }).sort((a, b) => a.left - b.left);
      const placed = [];
      for (const box of boxes) {
        const room = Math.max(0, box.top - ceiling);
        for (let guard = 0; guard < boxes.length; guard += 1) {
          const hit = placed.find(other => other.left < box.right + 4 && box.left < other.right + 4
            && other.top - other.lift < box.bottom - box.lift + 4 && box.top - box.lift < other.bottom - other.lift + 4);
          if (!hit) break;
          const need = box.bottom - (hit.top - hit.lift) + 4;
          if (need > room) { box.lift = room; break; }
          box.lift = need;
        }
        placed.push(box);
        if (box.lift) box.pin.style.setProperty("--lift", `${Math.round(box.lift)}px`);
        else box.pin.style.removeProperty("--lift");
      }
    };
    settle();
    let live = true;
    document.fonts?.ready.then(() => { if (live) settle(); });
    return () => { live = false; };
  }, [hills, size]);

  useEffect(() => {
    if (seen) return undefined;
    const node = wrapRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setSeen(true);
    }, { threshold: 0.25 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width || !size.height) return undefined;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const ctx = canvas.getContext("2d");
    if (liftRef.current >= 1 || !seen) {
      drawTerrain(ctx, field, size.width, size.height, easeOutCubic(liftRef.current), dpr, light);
      return undefined;
    }
    const start = performance.now() - liftRef.current * GROW_MS;
    let frame = 0;
    const tick = now => {
      liftRef.current = Math.min(1, (now - start) / GROW_MS);
      drawTerrain(ctx, field, size.width, size.height, easeOutCubic(liftRef.current), dpr, light);
      if (liftRef.current < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [field, size, light, seen]);

  function moveSpot(id, x, y) {
    setSpots(prev => ({
      ...prev,
      [id]: { x: clamp(x, AREA.minX, AREA.maxX), y: clamp(y, AREA.minY, AREA.maxY) }
    }));
  }

  function handlePointerDown(event, hill) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id: hill.id, startX: event.clientX, startY: event.clientY, x: hill.x, y: hill.y, moved: false };
  }

  function handlePointerMove(event) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    const spread = 0.8 + 0.2 * drag.y;
    moveSpot(drag.id, drag.x + dx / (size.width * 0.98 * spread), drag.y + dy / (size.height * DEPTH));
  }

  function handlePointerUp(hill) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.moved) {
      savePins(spotsRef.current);
    } else {
      onSelect?.(hill);
    }
  }

  function handleKeyDown(event, hill) {
    const step = event.shiftKey ? 0.06 : 0.02;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    moveSpot(hill.id, hill.x + move[0], hill.y + move[1]);
    queueMicrotask(() => savePins(spotsRef.current));
  }

  return (
    <div ref={wrapRef} className={`fxTerrain${className ? ` ${className}` : ""}`}>
      <canvas ref={canvasRef} aria-hidden="true" />
      {size.width > 0 && hills.map(hill => {
        const [x, y] = project(hill.x, hill.y, sampleField(field, hill.x, hill.y), size.width, size.height, 1);
        const state = hill.online ? "在线" : "离线";
        return (
          <button
            key={hill.id}
            type="button"
            className={`fxPin${hill.online ? " online" : ""}`}
            style={{ transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)` }}
            aria-label={`${hill.name}，${state}。拖动或用方向键调整位置，回车查看终端`}
            data-tip={`${hill.name} · ${state}`}
            data-tip-kicker="拖动改地形 · 点击看终端"
            onPointerDown={event => handlePointerDown(event, hill)}
            onPointerMove={handlePointerMove}
            onPointerUp={() => handlePointerUp(hill)}
            onPointerCancel={() => { dragRef.current = null; }}
            onKeyDown={event => handleKeyDown(event, hill)}
            onClick={event => { if (event.detail === 0) onSelect?.(hill); }}
          >
            <span className="fxPinLabel">{hill.label || hill.name}</span>
            <span className="fxPinStem" />
            <span className="fxPinHead" />
          </button>
        );
      })}
    </div>
  );
}
