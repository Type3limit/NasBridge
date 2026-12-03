import { useRef } from "react";

/*
 * Small effect pieces that are mostly CSS (styles in fx.css):
 * - ToastGlyph (recent.design jxikl9m, Agentic Toasts): a ring that empties
 *   over the toast's lifetime around a mark for its kind.
 * - PixelEq (a4hb69f, Voice UI Library): a pixel equaliser for the music
 *   dock, driven only by whether something is playing (no audio analysis).
 * - HoloCard (uwjp6z9, Holographic Card): foil and glare that follow the
 *   pointer, with a slight tilt.
 * - AiOrb (kt7lpcu, AI Voice State Orb): the AI job's state as an orb.
 */

const MARKS = {
  success: "M11.5 18.5l4.5 4.5 9-10",
  error: "M13.5 13.5l9 9M22.5 13.5l-9 9",
  warning: "M18 10.5v9M18 24.5v1.5",
  info: "M18 16v10M18 10.5v1.5"
};

export function ToastGlyph({ intent = "info", duration = 3600 }) {
  return (
    <span className={`fxToastGlyph ${intent}`} style={{ "--fx-life": `${duration}ms` }} aria-hidden="true">
      <svg viewBox="0 0 36 36">
        <circle className="track" cx="18" cy="18" r="15" />
        <circle className="life" cx="18" cy="18" r="15" pathLength="100" />
        <path className="mark" d={MARKS[intent] || MARKS.info} pathLength="100" />
      </svg>
    </span>
  );
}

export function PixelEq({ playing = false, columns = 7, className = "" }) {
  return (
    <span className={`fxEq${playing ? " playing" : ""}${className ? ` ${className}` : ""}`} style={{ "--fx-cols": columns }} aria-hidden="true">
      {Array.from({ length: columns }, (_, index) => <i key={index} style={{ "--fx-i": index }} />)}
    </span>
  );
}

export function HoloCard({ as: Tag = "div", className = "", children, ...rest }) {
  const ref = useRef(null);
  const track = event => {
    const node = ref.current;
    if (!node || event.pointerType === "touch") return;
    const rect = node.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    node.style.setProperty("--fx-mx", x.toFixed(3));
    node.style.setProperty("--fx-my", y.toFixed(3));
    node.style.setProperty("--fx-rx", `${((0.5 - y) * 9).toFixed(2)}deg`);
    node.style.setProperty("--fx-ry", `${((x - 0.5) * 11).toFixed(2)}deg`);
  };
  const reset = () => {
    const node = ref.current;
    if (!node) return;
    for (const name of ["--fx-mx", "--fx-my", "--fx-rx", "--fx-ry"]) node.style.removeProperty(name);
  };
  return (
    <Tag ref={ref} className={`fxHolo${className ? ` ${className}` : ""}`} onPointerMove={track} onPointerLeave={reset} {...rest}>
      {children}
      <span className="fxHoloFoil" aria-hidden="true" />
      <span className="fxHoloGlare" aria-hidden="true" />
    </Tag>
  );
}

const ORB_LABEL = { idle: "待命", listening: "排队中", thinking: "思考中", speaking: "已回答", error: "出错了" };

export function AiOrb({ state = "idle", size = 38 }) {
  return (
    <span className={`fxOrb ${state}`} style={{ "--fx-orb": `${size}px` }} role="img" aria-label={`AI ${ORB_LABEL[state] || ""}`}>
      <span className="fxOrbHalo" />
      <span className="fxOrbCore" />
      <span className="fxOrbSwirl" />
    </span>
  );
}

/*
 * PrismBand (recent.design myd098z, Octolane Footer): a closing band of
 * split light for the share page, the same prism line as the login horizon.
 */
export function PrismBand({ label = "NAS BRIDGE" }) {
  return (
    <footer className="fxPrismBand">
      <span className="fxPrismGlow" aria-hidden="true" />
      <span className="fxPrismLine" aria-hidden="true" />
      <span className="fxPrismLabel">{label}</span>
    </footer>
  );
}
