import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "./env";

/*
 * Drag-to-turn with momentum for the CSS 3D media views (poster cylinder,
 * sphere, CD ring, channel helix). Writes --fx-yaw and --fx-pitch on the
 * element, so turning never re-renders React. A drag only starts after a few
 * pixels, so clicks on the items inside still land. Idle drift and momentum
 * pause off screen and in a hidden tab; under reduced motion there is no
 * drift and spinTo() jumps straight to its target.
 */
const SENSITIVITY = 0.32;
const SUPPRESS_CLICK_MS = 250;

export function useSpin(ref, { drift = 0, pitch = false, pitchLimit = 45, onRest } = {}) {
  const api = useRef(null);
  const restRef = useRef(onRest);
  restRef.current = onRest;
  const driftRef = useRef(drift);
  driftRef.current = drift;

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const reduced = prefersReducedMotion();
    const s = { yaw: 0, pitch: 0, vy: 0, vp: 0, down: false, dragging: false, moved: 0, x: 0, y: 0, t: 0, pointer: null, tween: null, raf: 0, last: 0, onScreen: true, suppressUntil: 0, hover: false };
    const clampPitch = value => (pitch ? Math.max(-pitchLimit, Math.min(pitchLimit, value)) : 0);
    const apply = () => {
      el.style.setProperty("--fx-yaw", `${s.yaw.toFixed(2)}deg`);
      el.style.setProperty("--fx-pitch", `${s.pitch.toFixed(2)}deg`);
    };
    const settle = () => restRef.current?.(s.yaw, s.pitch);
    const tick = now => {
      s.raf = 0;
      const dt = s.last ? Math.min(0.05, (now - s.last) / 1000) : 0;
      s.last = now;
      let moving = false;
      if (s.tween) {
        const k = Math.min(1, (now - s.tween.start) / s.tween.duration);
        const e = 1 - (1 - k) ** 4;
        s.yaw = s.tween.fromYaw + (s.tween.toYaw - s.tween.fromYaw) * e;
        s.pitch = s.tween.fromPitch + (s.tween.toPitch - s.tween.fromPitch) * e;
        if (k >= 1) {
          const done = s.tween.done;
          s.tween = null;
          apply();
          done?.();
          settle();
        } else {
          moving = true;
        }
      } else if (!s.dragging) {
        if (Math.abs(s.vy) > 2 || Math.abs(s.vp) > 2) {
          s.yaw += s.vy * dt;
          s.pitch = clampPitch(s.pitch + s.vp * dt);
          const decay = Math.exp(-dt * 3.4);
          s.vy *= decay;
          s.vp *= decay;
          moving = true;
          if (Math.abs(s.vy) <= 2 && Math.abs(s.vp) <= 2) {
            s.vy = 0;
            s.vp = 0;
            settle();
          }
        }
        if (driftRef.current && !reduced && !s.hover) {
          s.yaw += driftRef.current * dt;
          moving = true;
        }
      }
      apply();
      if ((moving || s.dragging) && s.onScreen && !document.hidden) s.raf = requestAnimationFrame(tick);
    };
    const kick = () => {
      if (!s.raf) {
        s.last = 0;
        s.raf = requestAnimationFrame(tick);
      }
    };

    const onDown = event => {
      if (event.button !== 0) return;
      s.down = true;
      s.dragging = false;
      s.moved = 0;
      s.x = event.clientX;
      s.y = event.clientY;
      s.t = performance.now();
      s.pointer = event.pointerId;
    };
    const onMove = event => {
      if (!s.down || event.pointerId !== s.pointer) return;
      const dx = event.clientX - s.x;
      const dy = event.clientY - s.y;
      const now = performance.now();
      const dt = Math.max(0.008, (now - s.t) / 1000);
      s.x = event.clientX;
      s.y = event.clientY;
      s.t = now;
      s.moved += Math.abs(dx) + Math.abs(dy);
      if (!s.dragging) {
        if (s.moved < 6) return;
        s.dragging = true;
        s.tween = null;
        el.setPointerCapture?.(event.pointerId);
        el.classList.add("fxDragging");
        kick();
      }
      s.yaw += dx * SENSITIVITY;
      s.pitch = clampPitch(s.pitch - dy * SENSITIVITY);
      s.vy = s.vy * 0.6 + (dx * SENSITIVITY / dt) * 0.4;
      s.vp = pitch ? s.vp * 0.6 + (-dy * SENSITIVITY / dt) * 0.4 : 0;
    };
    const onUp = event => {
      if (!s.down || event.pointerId !== s.pointer) return;
      s.down = false;
      if (s.dragging) {
        s.dragging = false;
        s.suppressUntil = performance.now() + SUPPRESS_CLICK_MS;
        el.classList.remove("fxDragging");
        if (reduced) {
          s.vy = 0;
          s.vp = 0;
          settle();
        }
        kick();
      }
    };
    const onClickCapture = event => {
      if (performance.now() < s.suppressUntil) {
        event.stopPropagation();
        event.preventDefault();
      }
    };
    const onEnter = () => {
      s.hover = true;
    };
    const onLeave = () => {
      s.hover = false;
      kick();
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("click", onClickCapture, true);
    el.addEventListener("pointerenter", onEnter);
    el.addEventListener("pointerleave", onLeave);
    const intersection = new IntersectionObserver(([entry]) => {
      s.onScreen = entry.isIntersecting;
      if (s.onScreen) kick();
    });
    intersection.observe(el);
    const onVisibility = () => {
      if (!document.hidden) kick();
    };
    document.addEventListener("visibilitychange", onVisibility);

    api.current = {
      get yaw() {
        return s.yaw;
      },
      get pitch() {
        return s.pitch;
      },
      // Turn to an absolute angle; `turns` adds whole extra revolutions.
      spinTo(yaw, toPitch = s.pitch, { duration = 700, turns = 0, done } = {}) {
        let target = yaw;
        const delta = ((((target - s.yaw) % 360) + 540) % 360) - 180;
        target = s.yaw + delta + Math.sign(delta || 1) * 360 * turns;
        s.vy = 0;
        s.vp = 0;
        if (reduced || duration <= 0) {
          s.tween = null;
          s.yaw = target;
          s.pitch = clampPitch(toPitch);
          apply();
          done?.();
          settle();
          return;
        }
        s.tween = { start: performance.now(), duration, fromYaw: s.yaw, toYaw: target, fromPitch: s.pitch, toPitch: clampPitch(toPitch), done };
        kick();
      },
      nudge(deltaYaw) {
        this.spinTo(s.yaw + deltaYaw, s.pitch, { duration: 420 });
      }
    };
    apply();
    kick();
    return () => {
      cancelAnimationFrame(s.raf);
      intersection.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("click", onClickCapture, true);
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
      api.current = null;
    };
  }, [ref, pitch, pitchLimit]);

  return api;
}
