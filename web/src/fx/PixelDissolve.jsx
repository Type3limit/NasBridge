import { useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion, readColor, rgba, seededRandom } from "./env";

/*
 * Module switch (recent.design sibo8nl, Portfolio Work Transition). The stage
 * starts covered in blocks of the page colour that clear in a noisy
 * left-to-right sweep; blocks on the sweep front flash safety yellow for a
 * beat. The module number and code ride on top and fade with the blocks.
 * Mounted inside .tacWipe, so the old wipe's placement and its
 * reduced-motion switch-off still apply.
 */
const BLOCK = 22;
const DURATION = 620;
const FRONT = 0.06;
const FONT = 'Bahnschrift, "DIN Alternate", "Arial Narrow", sans-serif';

export default function PixelDissolve({ index, code }) {
  const canvasRef = useRef(null);
  const [done, setDone] = useState(prefersReducedMotion);

  // Layout effect: the first frame must be on the canvas before the browser
  // paints the new module, or it flashes through uncovered.
  useLayoutEffect(() => {
    if (done) return undefined;
    const canvas = canvasRef.current;
    const box = canvas.parentElement.getBoundingClientRect();
    const top = Math.max(0, -box.top);
    const width = Math.ceil(box.width);
    const height = Math.ceil(Math.max(1, Math.min(box.height - top, window.innerHeight)));
    canvas.width = width;
    canvas.height = height;
    canvas.style.top = `${top}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    const cols = Math.ceil(width / BLOCK);
    const rows = Math.ceil(height / BLOCK);
    const random = seededRandom(Date.now());
    // Mostly a left-to-right sweep with a ragged edge; a third of the blocks
    // flash on the front, the rest just clear.
    const order = new Float32Array(cols * rows);
    const flashes = new Uint8Array(cols * rows);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        order[row * cols + col] = 0.74 * (col / cols) + 0.26 * random();
        flashes[row * cols + col] = random() < 0.34 ? 1 : 0;
      }
    }
    const paper = rgba(readColor("--page-bg"));
    const flash = rgba(readColor("--accent-solid"));
    const ink = rgba(readColor("--brand"));
    const textInk = rgba(readColor("--text"));
    const start = performance.now();
    let frame = 0;

    const draw = now => {
      const t = Math.min(1, (now - start) / DURATION);
      const front = t * (1 + 2 * FRONT) - FRONT;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = paper;
      for (let i = 0; i < order.length; i += 1) {
        if (order[i] > front) ctx.fillRect((i % cols) * BLOCK, Math.floor(i / cols) * BLOCK, BLOCK, BLOCK);
      }
      ctx.fillStyle = flash;
      for (let i = 0; i < order.length; i += 1) {
        const lag = front - order[i];
        if (flashes[i] && lag >= 0 && lag < FRONT) {
          ctx.globalAlpha = 0.9 * (1 - lag / FRONT);
          ctx.fillRect((i % cols) * BLOCK + 3, Math.floor(i / cols) * BLOCK + 3, BLOCK - 6, BLOCK - 6);
        }
      }
      ctx.globalAlpha = Math.max(0, 1 - t * 1.7);
      if (ctx.globalAlpha > 0) {
        const size = Math.round(Math.min(120, width * 0.16));
        const x = width * 0.08;
        const y = height * 0.42;
        ctx.textBaseline = "middle";
        ctx.font = `700 ${size}px ${FONT}`;
        const indexWidth = ctx.measureText(index).width;
        ctx.lineWidth = 1;
        ctx.strokeStyle = ink;
        ctx.strokeText(index, x, y);
        ctx.font = `700 ${Math.round(size * 0.24)}px ${FONT}`;
        ctx.fillStyle = textInk;
        ctx.fillText(Array.from(code).join(" "), x + indexWidth + 24, y);
      }
      ctx.globalAlpha = 1;
      if (t < 1) {
        frame = requestAnimationFrame(draw);
      } else {
        setDone(true);
      }
    };
    draw(start);
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [done, index, code]);

  if (done) return null;
  return (
    <div className="tacWipe fxDissolve" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
