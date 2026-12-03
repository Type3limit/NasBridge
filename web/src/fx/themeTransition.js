import { flushSync } from "react-dom";
import { prefersReducedMotion } from "./env";

/*
 * Theme switch as a reveal (recent.design giax8gr, OpenCode Reloaded): the
 * new theme spreads out in a circle from the switch that was pressed. Uses
 * the View Transitions API where the browser has it; elsewhere, and with
 * reduced motion, the theme simply changes.
 */
export function switchTheme(toggle, origin) {
  if (typeof document.startViewTransition !== "function" || prefersReducedMotion()) {
    toggle();
    return;
  }
  const rect = origin?.getBoundingClientRect();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 40;
  const y = rect ? rect.top + rect.height / 2 : 32;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = document.startViewTransition(() => {
    flushSync(toggle);
  });
  transition.ready.then(() => {
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 640, easing: "cubic-bezier(.2, .8, .2, 1)", pseudoElement: "::view-transition-new(root)" }
    );
  }).catch(() => {});
}
