import { useEffect, useState, useSyncExternalStore } from "react";

/*
 * Shared switches for the effects layer (src/fx).
 *
 * One motion gate for the whole app: when the person asks for reduced motion,
 * every effect draws a single still frame and stops. Canvas and WebGL cannot
 * read CSS variables, so effects resolve the theme tokens here and re-read
 * them when <html data-theme> flips.
 */

function mediaStore(query) {
  return {
    subscribe(onChange) {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    get: () => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches)
  };
}

const reduceStore = mediaStore("(prefers-reduced-motion: reduce)");
const narrowStore = mediaStore("(max-width: 760px)");
const never = () => false;

export const prefersReducedMotion = reduceStore.get;

export function useReducedMotion() {
  return useSyncExternalStore(reduceStore.subscribe, reduceStore.get, never);
}

function constrainedDevice() {
  if (typeof navigator === "undefined") return false;
  return Boolean(navigator.connection?.saveData) || (navigator.hardwareConcurrency || 8) <= 4;
}

// full: animate, WebGL allowed. lite: phones, data saver or few cores; keep
// the motion cheap and skip WebGL. static: reduced motion, one frame only.
export function useFxTier() {
  const reduce = useReducedMotion();
  const narrow = useSyncExternalStore(narrowStore.subscribe, narrowStore.get, never);
  if (reduce) return "static";
  if (narrow || constrainedDevice()) return "lite";
  return "full";
}

let webgl2 = null;
export function supportsWebGL2() {
  if (webgl2 === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webgl2 = Boolean(gl);
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}

const themeStore = {
  subscribe(onChange) {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  },
  get: () => document.documentElement.dataset.theme || "dark"
};

export function useThemeMode() {
  return useSyncExternalStore(themeStore.subscribe, themeStore.get, () => "dark");
}

let colorProbe = null;
// Any CSS colour, or a custom property name such as "--brand", as [r, g, b] in 0..1.
export function readColor(value, element = document.documentElement) {
  const raw = value.startsWith("--") ? getComputedStyle(element).getPropertyValue(value).trim() : value;
  colorProbe ||= document.createElement("canvas").getContext("2d");
  colorProbe.fillStyle = "#000";
  colorProbe.fillStyle = raw || "#000";
  const parsed = colorProbe.fillStyle;
  if (parsed.startsWith("#")) {
    const n = parseInt(parsed.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const [r = 0, g = 0, b = 0] = parsed.match(/[\d.]+/g)?.map(Number) || [];
  return [r / 255, g / 255, b / 255];
}

export function rgba([r, g, b], alpha = 1) {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
}

// True while the element is on screen and the tab is visible; ambient loops
// run only then.
export function useOnScreen(ref, rootMargin = "120px") {
  const [onScreen, setOnScreen] = useState(false);
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setOnScreen(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { rootMargin });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, rootMargin]);
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return onScreen && visible;
}

export function hashString(text) {
  let hash = 2166136261;
  for (const ch of String(text)) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// Small deterministic PRNG (mulberry32), so layouts stay put between visits.
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const easeOutCubic = t => 1 - (1 - t) ** 3;
export const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
