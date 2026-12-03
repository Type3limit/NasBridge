import { useEffect, useRef, useState } from "react";

/*
 * CSS-3D take on the glass core (recent.design 8r9hgol, Rolling Dial): a
 * glass cube inside a ticked dial ring with a serif numeral in front.
 * When the value changes the cube rolls a quarter turn and the ring steps.
 * Two uses: the stand-in for the WebGL core on phones and low-power devices,
 * and, with `spinning`, a loading indicator.
 */
export default function CubeDial({ value = "", size = 120, spinning = false, label }) {
  const text = spinning ? "" : String(value).slice(-2);
  const [rolls, setRolls] = useState(0);
  const previous = useRef(text);
  useEffect(() => {
    if (previous.current !== text) {
      previous.current = text;
      setRolls(count => count + 1);
    }
  }, [text]);
  return (
    <div
      className={`fxCube${spinning ? " spinning" : ""}`}
      style={{ "--fx-cube": `${size}px`, "--fx-roll": rolls }}
      role={spinning ? "status" : undefined}
      aria-label={label}
    >
      <span className="fxCubeRing" aria-hidden="true" />
      <span className="fxCubeBody" aria-hidden="true">
        {["front", "back", "left", "right", "top", "bottom"].map(face => <span key={face} className={`fxCubeFace ${face}`} />)}
      </span>
      {text ? <span className="fxCubeNumber" aria-hidden="true">{text}</span> : null}
    </div>
  );
}

/* Loading stand-in for the lazily loaded modules: the cube rolling in place. */
export function CubeLoader({ label = "正在载入" }) {
  return (
    <div className="fxLoader">
      <CubeDial spinning size={54} label={label} />
      <span aria-hidden="true">{label}</span>
    </div>
  );
}
