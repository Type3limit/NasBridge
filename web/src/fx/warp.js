import { prefersReducedMotion, readColor, rgba } from "./env";

/*
 * Warp on entry (recent.design n07wljf, Framer /ask-me): after a successful
 * sign-in the screen pulls into a field of streaking light for a moment and
 * the console is revealed behind it. A plain overlay outside React, so it
 * keeps running while the login page is swapped for the console underneath.
 */
const DURATION = 1150;
const STARS = 420;

export function playWarp() {
  if (prefersReducedMotion() || typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.className = "fxWarp";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = window.innerWidth;
  const height = window.innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const background = rgba(readColor("--page-bg"));
  const accent = readColor("--accent-solid");
  const cx = width / 2;
  const cy = height / 2;
  const reach = Math.hypot(cx, cy);
  const stars = Array.from({ length: STARS }, () => ({
    angle: Math.random() * Math.PI * 2,
    depth: 0.05 + Math.random() * 0.95,
    warm: Math.random() < 0.35
  }));
  const start = performance.now();
  const step = now => {
    const t = Math.min(1, (now - start) / DURATION);
    // Speed builds for the first 55%, then everything clears away.
    const surge = t < 0.55 ? (t / 0.55) ** 2 : 1;
    const clear = t < 0.55 ? 0 : (t - 0.55) / 0.45;
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = Math.min(1, t / 0.18) * (1 - clear);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.lineCap = "round";
    for (const star of stars) {
      const near = (star.depth + surge * 0.9) % 1;
      const r1 = reach * near ** 2.2;
      const r0 = Math.max(0, r1 - reach * (0.015 + surge * 0.22) * near);
      const dx = Math.cos(star.angle);
      const dy = Math.sin(star.angle);
      ctx.strokeStyle = star.warm ? rgba(accent, 0.9) : `rgba(233, 237, 240, ${(0.35 + near * 0.6).toFixed(2)})`;
      ctx.lineWidth = 0.6 + near * 2.2;
      ctx.beginPath();
      ctx.moveTo(cx + dx * r0, cy + dy * r0);
      ctx.lineTo(cx + dx * r1, cy + dy * r1);
      ctx.stroke();
    }
    if (t < 1) requestAnimationFrame(step);
    else canvas.remove();
  };
  requestAnimationFrame(step);
}
