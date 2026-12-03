// Seven-segment digits shared by the glass core (canvas texture) and the CSS
// cube (inline SVG). Segments: a top, b upper right, c lower right, d bottom,
// e lower left, f upper left, g middle.
export const SEGMENTS = {
  "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
  "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg", "-": "g"
};

// Hexagonal segment outlines for one digit cell (w x h, stroke t), unslanted.
export function segmentPolygons(w, h, t) {
  const gap = t * 0.2;
  const half = h / 2;
  const across = (x0, x1, y) => [
    [x0 + t / 2 + gap, y], [x0 + t + gap, y - t / 2], [x1 - t - gap, y - t / 2],
    [x1 - t / 2 - gap, y], [x1 - t - gap, y + t / 2], [x0 + t + gap, y + t / 2]
  ];
  const down = (x, y0, y1) => [
    [x, y0 + t / 2 + gap], [x + t / 2, y0 + t + gap], [x + t / 2, y1 - t - gap],
    [x, y1 - t / 2 - gap], [x - t / 2, y1 - t - gap], [x - t / 2, y0 + t + gap]
  ];
  return {
    a: across(0, w, t / 2), g: across(0, w, half), d: across(0, w, h - t / 2),
    f: down(t / 2, 0, half), b: down(w - t / 2, 0, half), e: down(t / 2, half, h), c: down(w - t / 2, half, h)
  };
}

export function SegmentDigits({ text, className = "" }) {
  const glyphs = Array.from(String(text));
  const w = 40;
  const h = 70;
  const t = 8;
  const gap = 12;
  const polygons = segmentPolygons(w, h, t);
  const width = glyphs.length * w + (glyphs.length - 1) * gap + 10;
  return (
    <svg className={`fxSegments ${className}`} viewBox={`-4 -2 ${width} ${h + 4}`} aria-hidden="true">
      <g transform="skewX(-6)">
        {glyphs.map((glyph, index) => {
          const lit = SEGMENTS[glyph] || "";
          return Object.entries(polygons).map(([name, points]) => (
            <polygon
              key={`${index}${name}`}
              className={lit.includes(name) ? "on" : ""}
              points={points.map(([x, y]) => `${(x + index * (w + gap) + 6).toFixed(1)},${y.toFixed(1)}`).join(" ")}
            />
          ));
        })}
      </g>
    </svg>
  );
}
