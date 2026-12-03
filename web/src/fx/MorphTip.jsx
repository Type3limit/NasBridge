import { useEffect, useLayoutEffect, useRef, useState } from "react";

/*
 * One tooltip for the whole app (recent.design e4yk23h, Morphing Tooltips).
 * Elements opt in with data-tip (text), data-tip-kicker (a small line above),
 * data-tip-gauge (0..1, adds a meter) and data-tip-side ("right" for the nav
 * rail). Moving from one target to the next, the same tip glides over and
 * resizes to the new content instead of vanishing and reappearing.
 * Mouse and keyboard focus only; touch screens keep their own behaviour.
 * Styled as a dynamic island: it springs open from a pill, and on a glide it
 * stretches along the way and settles on arrival.
 */
const GAP = 10;

function readTarget(target) {
  const rect = target.getBoundingClientRect();
  const gauge = target.dataset.tipGauge;
  return {
    text: target.dataset.tip,
    kicker: target.dataset.tipKicker || "",
    gauge: gauge === undefined || gauge === "" ? null : Math.min(1, Math.max(0, Number(gauge))),
    side: target.dataset.tipSide || "top",
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
  };
}

export default function MorphTip() {
  const [tip, setTip] = useState(null);
  const [visible, setVisible] = useState(false);
  const [box, setBox] = useState({ x: 0, y: 0, w: 0, h: 0 });
  // When the tip appears from hidden it jumps into place; only moves between
  // targets glide.
  const [jump, setJump] = useState(true);
  const bodyRef = useRef(null);
  const tipRef = useRef(null);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return undefined;
    let current = null;
    let shown = false;
    let hideTimer = 0;
    const show = target => {
      clearTimeout(hideTimer);
      if (!shown) setJump(true);
      shown = true;
      current = target;
      setTip(readTarget(target));
      setVisible(true);
    };
    const hide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        current = null;
        shown = false;
        setVisible(false);
      }, 140);
    };
    const tipTarget = event => (event.target instanceof Element ? event.target.closest("[data-tip]") : null);
    const onOver = event => {
      const target = tipTarget(event);
      if (!target || !target.dataset.tip) return;
      if (target !== current) show(target);
      else clearTimeout(hideTimer);
    };
    const onOut = event => {
      const target = tipTarget(event);
      if (target && !target.contains(event.relatedTarget)) hide();
    };
    const onFocus = event => {
      const target = tipTarget(event);
      if (target?.dataset.tip && target.matches(":focus-visible")) show(target);
    };
    const dismiss = () => {
      clearTimeout(hideTimer);
      current = null;
      shown = false;
      setVisible(false);
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      clearTimeout(hideTimer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, []);

  // Measure the new content, then place the box beside its target.
  useLayoutEffect(() => {
    if (!tip || !bodyRef.current) return;
    const w = Math.ceil(bodyRef.current.offsetWidth);
    const h = Math.ceil(bodyRef.current.offsetHeight);
    const { rect, side } = tip;
    let x;
    let y;
    if (side === "right") {
      x = rect.right + GAP;
      y = rect.top + rect.height / 2 - h / 2;
    } else {
      x = rect.left + rect.width / 2 - w / 2;
      y = rect.top - h - GAP;
      if (y < 8) y = rect.bottom + GAP;
    }
    x = Math.min(window.innerWidth - w - 8, Math.max(8, x));
    y = Math.min(window.innerHeight - h - 8, Math.max(8, y));
    const from = boxRef.current;
    boxRef.current = { x, y };
    setBox({ x, y, w, h });
    // A glide (not an appearance): stretch along the direction of travel.
    if (!jump && from && tipRef.current?.animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      const along = Math.abs(y - from.y) > Math.abs(x - from.x) ? ".92 1.08" : "1.07 .9";
      tipRef.current.animate([{ scale: "1 1" }, { scale: along, offset: 0.35 }, { scale: "1 1" }], { duration: 440, easing: "ease-out" });
    }
    const frame = requestAnimationFrame(() => setJump(false));
    return () => cancelAnimationFrame(frame);
  }, [tip]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!tip) return null;
  return (
    <div
      ref={tipRef}
      className={`fxTip${visible ? " on" : ""}${jump ? " jump" : ""}`}
      style={{ transform: `translate3d(${box.x}px, ${box.y}px, 0)`, width: box.w, height: box.h }}
      aria-hidden="true"
    >
      <div className="fxTipBody" ref={bodyRef} key={`${tip.kicker}|${tip.text}|${tip.gauge}`}>
        {tip.kicker ? <span className="fxTipKicker">{tip.kicker}</span> : null}
        <span className="fxTipText">{tip.text}</span>
        {tip.gauge !== null ? (
          <span className="fxTipGauge">
            <span className="fxTipMeter" style={{ "--fx-gauge": tip.gauge }} />
            <b>{Math.round(tip.gauge * 100)}%</b>
          </span>
        ) : null}
      </div>
    </div>
  );
}
