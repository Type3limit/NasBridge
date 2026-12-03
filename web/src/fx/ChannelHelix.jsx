import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "./env";
import { useSpin } from "./spin";

/*
 * TV standby: channel logos on a slowly turning helix (recent.design
 * lqf6134, Dither Helix Carousel). The helix resolves out of an ordered
 * (Bayer) dither when it appears. At most 36 channels, a few from each group
 * so the helix shows the range of the list. Drag to turn it; click a channel
 * to start watching.
 */
const MAX_ITEMS = 36;
const PER_TURN = 10;
const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
const CELL = 4;
const DISSOLVE_MS = 900;

function spread(channels) {
  const groups = new Map();
  for (const channel of channels) {
    if (!channel.logo) continue;
    if (!groups.has(channel.group)) groups.set(channel.group, []);
    groups.get(channel.group).push(channel);
  }
  const picked = [];
  const queues = [...groups.values()];
  for (let round = 0; picked.length < MAX_ITEMS && queues.some(queue => queue.length > round); round += 1) {
    for (const queue of queues) {
      if (queue[round] && picked.length < MAX_ITEMS) picked.push(queue[round]);
    }
  }
  return picked;
}

function backgroundOf(element) {
  for (let node = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return getComputedStyle(document.documentElement).getPropertyValue("--page-bg") || "#07090c";
}

function DitherReveal() {
  const canvasRef = useRef(null);
  const [done, setDone] = useState(prefersReducedMotion);
  useLayoutEffect(() => {
    if (done) return undefined;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const cols = Math.ceil(rect.width / CELL);
    const rows = Math.ceil(rect.height / CELL);
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext("2d");
    const fill = backgroundOf(canvas.parentElement);
    const start = performance.now();
    let frame = 0;
    const draw = now => {
      const t = Math.min(1, (now - start) / DISSOLVE_MS);
      ctx.clearRect(0, 0, cols, rows);
      ctx.fillStyle = fill;
      for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < cols; x += 1) {
          // Sweep from the centre outwards, thresholded through the Bayer matrix.
          const reach = Math.hypot(x / cols - 0.5, y / rows - 0.5) * 1.4;
          if (BAYER[(y % 8) * 8 + (x % 8)] / 64 + reach * 0.6 > t * 1.6) ctx.fillRect(x, y, 1, 1);
        }
      }
      if (t < 1) frame = requestAnimationFrame(draw);
      else setDone(true);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [done]);
  return done ? null : <canvas ref={canvasRef} className="fxDither" aria-hidden="true" />;
}

export default function ChannelHelix({ channels, onSelect, fallback = null }) {
  const items = useMemo(() => spread(channels || []), [channels]);
  if (items.length < 6) return fallback;
  return <HelixStage items={items} onSelect={onSelect} />;
}

// Mounted only once there are channels, so the turning hooks onto a real element.
function HelixStage({ items, onSelect }) {
  const stageRef = useRef(null);
  useSpin(stageRef, { drift: 7 });
  const step = 360 / PER_TURN;
  const rise = 13;
  return (
    <div className="fxHelix" ref={stageRef} style={{ "--fx-rise": `${rise}px`, "--fx-height": `${items.length * rise}px` }} role="group" aria-label="频道螺旋：拖动转动，点击频道开始观看">
      <div className="fxHelixSpine">
        {items.map((channel, index) => (
          <button
            key={channel.key}
            type="button"
            className="fxHelixItem"
            style={{ transform: `translateY(${((index - (items.length - 1) / 2) * rise).toFixed(1)}px) rotateY(${(index * step).toFixed(1)}deg) translateZ(var(--fx-helix-r))` }}
            onClick={() => onSelect(channel)}
            title={channel.name}
          >
            <img src={channel.logo} alt="" draggable="false" decoding="async" onError={event => { event.currentTarget.style.visibility = "hidden"; }} />
            <span>{channel.name}</span>
          </button>
        ))}
      </div>
      <DitherReveal />
    </div>
  );
}
