import { useEffect, useState } from "react";
import { prefersReducedMotion } from "./env";

/*
 * Decoding title (recent.design giax8gr, OpenCode Reloaded). Letters cycle
 * through noise and lock in from left to right. Latin swaps with Latin noise
 * and CJK with CJK noise, so the line keeps its width while it decodes;
 * punctuation and spaces never move.
 */
const LATIN = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789#%&*+<>";
const CJK = "電網節點儲傳輸鏈路終端信號數據鎖頻段磁軌陣列";
const WIDE = /[⺀-鿿豈-﫿＀-￯]/;
const SCRAMBLES = /[\p{L}\p{N}]/u;
const STEP_MS = 42;

function scramble(glyphs, locked) {
  return glyphs.map((ch, index) => {
    if (index < locked || !SCRAMBLES.test(ch)) return ch;
    const pool = WIDE.test(ch) ? CJK : LATIN;
    return pool[Math.floor(Math.random() * pool.length)];
  }).join("");
}

export default function ScrambleText({ text = "", duration = 640, className }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? text : scramble(Array.from(text), 0)));
  useEffect(() => {
    const glyphs = Array.from(text);
    if (prefersReducedMotion() || !glyphs.length) {
      setShown(text);
      return undefined;
    }
    const start = performance.now();
    let last = 0;
    let frame = 0;
    const tick = now => {
      const progress = Math.min(1, (now - start) / duration);
      if (now - last >= STEP_MS || progress === 1) {
        last = now;
        setShown(progress === 1 ? text : scramble(glyphs, Math.floor(progress * glyphs.length)));
      }
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, duration]);
  return (
    <span className={className}>
      <span className="fxSrOnly">{text}</span>
      <span aria-hidden="true">{shown}</span>
    </span>
  );
}
