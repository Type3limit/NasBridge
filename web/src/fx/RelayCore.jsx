import { lazy, Suspense } from "react";
import CubeDial from "./CubeDial";
import { supportsWebGL2, useFxTier } from "./env";

const GlassCore = lazy(() => import("./GlassCore"));

// The glass core needs three.js and a GPU; phones, low-power devices and
// reduced motion get the CSS cube, which shows the same reading.
export function useGlassCore() {
  return useFxTier() === "full" && supportsWebGL2();
}

export default function RelayCore({ value, label }) {
  const glass = useGlassCore();
  const cube = <div className="fxCoreFallback"><CubeDial value={value} size={118} label={label} /></div>;
  if (!glass) return cube;
  return (
    <Suspense fallback={cube}>
      <GlassCore value={value} label={label} />
    </Suspense>
  );
}
