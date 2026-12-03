/*
 * One pointer listener for the whole page (Obsidian interaction layer).
 *
 * - Pointer light: buttons and glass controls get --mx/--my (px inside the
 *   element) so ui/obsidian-base.css can place a specular highlight there.
 * - Tilt: elements marked data-fx-tilt lean toward the pointer (--rx/--ry)
 *   and get --gx/--gy (%) for a glare. Off for touch and reduced motion.
 *
 * Work is batched to one write per animation frame; nothing runs while the
 * pointer is still.
 */
const LIGHT = ".fui-Button, .iconActionButton, .obsLight";
const TILT = "[data-fx-tilt]";
const MAX_TILT = 7;

let installed = false;

export function installInteraction() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let pending = null;
  let frame = 0;
  let tilted = null;

  const release = element => {
    element.classList.remove("fxTilting");
    element.style.setProperty("--rx", "0deg");
    element.style.setProperty("--ry", "0deg");
  };

  const apply = () => {
    frame = 0;
    const event = pending;
    pending = null;
    if (!event) return;
    const target = event.target instanceof Element ? event.target : null;
    const light = target?.closest(LIGHT);
    if (light) {
      const box = light.getBoundingClientRect();
      light.style.setProperty("--mx", `${Math.round(event.clientX - box.left)}px`);
      light.style.setProperty("--my", `${Math.round(event.clientY - box.top)}px`);
    }
    const tilt = reduce?.matches ? null : target?.closest(TILT);
    if (tilted && tilted !== tilt) release(tilted);
    tilted = tilt;
    if (!tilt) return;
    const box = tilt.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
    tilt.classList.add("fxTilting");
    tilt.style.setProperty("--rx", `${((0.5 - y) * MAX_TILT).toFixed(2)}deg`);
    tilt.style.setProperty("--ry", `${((x - 0.5) * MAX_TILT * 1.3).toFixed(2)}deg`);
    tilt.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
    tilt.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
  };

  document.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    pending = event;
    if (!frame) frame = requestAnimationFrame(apply);
  }, { passive: true });
  document.addEventListener("pointerleave", () => {
    if (tilted) release(tilted);
    tilted = null;
  });
}
