import { Children, cloneElement, useEffect, useMemo, useState } from "react";
import { prefersReducedMotion, seededRandom } from "./env";

/*
 * Fractured wordmark (recent.design ld870xq, Ice Fracture — reference only,
 * so approximated in CSS). The heading arrives as slices of itself, cut
 * along kinked crack lines, that slide and turn into place; a glint runs
 * down the cracks, then the slices give way to the one real heading. The
 * real heading stays in the tree throughout (only transparent) so its text
 * is read once and the layout never shifts.
 */
const SLICES = 7;
const DONE_AFTER = 1900;

function buildCracks() {
  const random = seededRandom(20261202);
  const cuts = [];
  for (let i = 1; i < SLICES; i += 1) {
    const base = (i / SLICES) * 100;
    cuts.push({ top: base + (random() - 0.5) * 9, midX: base + (random() - 0.5) * 12, midY: 30 + random() * 40, bottom: base + (random() - 0.5) * 9 });
  }
  const left = { top: -40, midX: -40, midY: 50, bottom: -40 };
  const right = { top: 160, midX: 160, midY: 50, bottom: 160 };
  const edges = [left, ...cuts, right];
  const slices = [];
  for (let i = 0; i < SLICES; i += 1) {
    const a = edges[i];
    const b = edges[i + 1];
    const points = [[a.top, -30], [b.top, -30], [b.midX, b.midY], [b.bottom, 130], [a.bottom, 130], [a.midX, a.midY]];
    slices.push({
      clip: `polygon(${points.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(", ")})`,
      dx: `${((random() - 0.5) * 120).toFixed(1)}px`,
      dy: `${((random() - 0.5) * 70).toFixed(1)}px`,
      rot: `${((random() - 0.5) * 16).toFixed(1)}deg`,
      delay: `${i * 45}ms`
    });
  }
  return { slices, cuts };
}

export default function FractureTitle({ children }) {
  const [done, setDone] = useState(prefersReducedMotion);
  const { slices, cuts } = useMemo(buildCracks, []);
  const heading = Children.only(children);

  useEffect(() => {
    if (done) return undefined;
    const timer = setTimeout(() => setDone(true), DONE_AFTER);
    return () => clearTimeout(timer);
  }, [done]);

  return (
    <div className={`fxFracture${done ? " done" : ""}`}>
      {heading}
      {done ? null : (
        <>
          {slices.map((slice, index) => (
            <div key={index} className="fxSlice" aria-hidden="true" style={{ clipPath: slice.clip, "--fx-dx": slice.dx, "--fx-dy": slice.dy, "--fx-rot": slice.rot, "--fx-delay": slice.delay }}>
              {cloneElement(heading, { "aria-hidden": true })}
            </div>
          ))}
          <svg className="fxCracks" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {cuts.map((cut, index) => (
              <polyline key={index} points={`${cut.top},0 ${cut.midX},${cut.midY} ${cut.bottom},100`} pathLength="100" style={{ animationDelay: `${900 + index * 70}ms` }} />
            ))}
          </svg>
        </>
      )}
    </div>
  );
}
