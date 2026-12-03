import { useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion, readColor, rgba } from "./env";

/*
 * ASCII image loader (recent.design igha6dd). A freshly fetched thumbnail
 * resolves out of character noise: glyphs scatter in, settle into a
 * brightness map of the picture, then the picture fades through. P2P
 * thumbnails take a while, so the arrival gets a moment. Each thumbnail plays
 * once per session (revealKey); cached ones, and reduced motion, show the
 * image directly. The <img> stays a direct child of its button so existing
 * thumbnail styles keep applying; the canvas lies over it.
 */
const RAMP = " .:-=+*#%@";
const DURATION = 950;
const CELL_W = 6;
const CELL_H = 9;
const played = new Set();

const smooth = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

// Where object-fit puts the picture inside its box.
function drawnRect(img, boxW, boxH) {
  const fit = getComputedStyle(img).objectFit;
  const ratio = img.naturalWidth / img.naturalHeight || 1;
  if (fit !== "contain") return { x: 0, y: 0, w: boxW, h: boxH, crop: fit === "cover" };
  const w = Math.min(boxW, boxH * ratio);
  const h = w / ratio;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h, crop: false };
}

export default function AsciiImage({ src, revealKey, reveal = false, className = "", alt = "", ...rest }) {
  const [playing, setPlaying] = useState(() => Boolean(reveal && revealKey && !played.has(revealKey) && !prefersReducedMotion()));
  const imgRef = useRef(null);
  const canvasRef = useRef(null);

  useLayoutEffect(() => {
    if (!playing) return undefined;
    played.add(revealKey);
    const img = imgRef.current;
    const canvas = canvasRef.current;
    img.style.opacity = "0";
    let frame = 0;
    let cancelled = false;
    const finish = () => {
      img.style.opacity = "";
      setPlaying(false);
    };
    const begin = () => {
      if (cancelled) return;
      const box = img.getBoundingClientRect();
      const boxW = Math.max(1, Math.round(box.width));
      const boxH = Math.max(1, Math.round(box.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = boxW * dpr;
      canvas.height = boxH * dpr;
      // Place the canvas over the image relative to its own containing block.
      const host = canvas.offsetParent || document.body;
      const hostBox = host.getBoundingClientRect();
      const left = box.left - hostBox.left - host.clientLeft + host.scrollLeft;
      const top = box.top - hostBox.top - host.clientTop + host.scrollTop;
      Object.assign(canvas.style, { left: `${left}px`, top: `${top}px`, width: `${boxW}px`, height: `${boxH}px` });
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const rect = drawnRect(img, boxW, boxH);
      const cols = Math.max(4, Math.floor(rect.w / CELL_W));
      const rows = Math.max(3, Math.floor(rect.h / CELL_H));
      const sample = document.createElement("canvas");
      sample.width = cols;
      sample.height = rows;
      const sctx = sample.getContext("2d", { willReadFrequently: true });
      if (rect.crop) {
        const scale = Math.max(cols / img.naturalWidth, rows / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        sctx.drawImage(img, (cols - w) / 2, (rows - h) / 2, w, h);
      } else {
        sctx.drawImage(img, 0, 0, cols, rows);
      }
      let pixels;
      try {
        pixels = sctx.getImageData(0, 0, cols, rows).data;
      } catch {
        // A cross-origin picture taints the canvas; show it plainly.
        finish();
        return;
      }
      const target = new Uint8Array(cols * rows);
      const lockAt = new Float32Array(cols * rows);
      for (let i = 0; i < cols * rows; i += 1) {
        const lum = (0.2126 * pixels[i * 4] + 0.7152 * pixels[i * 4 + 1] + 0.0722 * pixels[i * 4 + 2]) / 255;
        target[i] = Math.round(lum * (RAMP.length - 1));
        lockAt[i] = 0.35 + Math.random() * 0.4;
      }
      const ink = rgba(readColor("--brand"));
      const start = performance.now();
      const draw = now => {
        if (cancelled) return;
        const t = Math.min(1, (now - start) / DURATION);
        ctx.clearRect(0, 0, boxW, boxH);
        ctx.globalAlpha = 1 - smooth(0.7, 1, t);
        ctx.fillStyle = ink;
        ctx.font = `${CELL_H}px "Cascadia Mono", Consolas, monospace`;
        ctx.textBaseline = "top";
        const density = smooth(0, 0.35, t);
        for (let i = 0; i < cols * rows; i += 1) {
          let glyph;
          if (t >= lockAt[i]) {
            glyph = RAMP[target[i]];
          } else if (Math.random() < density) {
            glyph = RAMP[1 + Math.floor(Math.random() * (RAMP.length - 1))];
          } else {
            continue;
          }
          if (glyph !== " ") ctx.fillText(glyph, rect.x + (i % cols) * CELL_W, rect.y + Math.floor(i / cols) * CELL_H);
        }
        img.style.opacity = String(smooth(0.6, 1, t));
        if (t < 1) frame = requestAnimationFrame(draw);
        else finish();
      };
      frame = requestAnimationFrame(draw);
    };
    if (img.complete && img.naturalWidth) begin();
    else img.addEventListener("load", begin, { once: true });
    img.addEventListener("error", finish, { once: true });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      img.removeEventListener("load", begin);
      img.style.opacity = "";
    };
  }, [playing, revealKey]);

  return (
    <>
      <img ref={imgRef} src={src} className={className} alt={alt} {...rest} />
      {playing ? <canvas ref={canvasRef} className="fxAsciiCanvas" aria-hidden="true" /> : null}
    </>
  );
}
