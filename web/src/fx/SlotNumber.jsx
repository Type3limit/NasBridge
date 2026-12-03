/*
 * Rolling counter (recent.design 00aws7d, Slot-Text). Each digit is a 0-9
 * reel that slides to its value, so only the places that change move. Reels
 * are keyed from the right: 9 -> 10 rolls the ones place and adds a tens reel
 * instead of rolling everything. Other characters ("/", "ON") sit still.
 * The first paint rolls up from zero (@starting-style), once.
 */
const REEL = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

export default function SlotNumber({ value, pad = 0, className = "" }) {
  const text = typeof value === "number" && Number.isFinite(value)
    ? String(value).padStart(pad, "0")
    : String(value ?? "");
  const glyphs = Array.from(text);
  return (
    <span className={`fxSlot${className ? ` ${className}` : ""}`}>
      <span className="fxSrOnly">{text}</span>
      {glyphs.map((glyph, index) => {
        const place = glyphs.length - index;
        if (glyph < "0" || glyph > "9") {
          return <span key={`c${place}`} className="fxSlotChar" aria-hidden="true">{glyph}</span>;
        }
        return (
          <span key={`d${place}`} className="fxSlotCol" aria-hidden="true">
            <span className="fxSlotReel" style={{ "--fx-digit": glyph, "--fx-place": place }}>
              {REEL.map(digit => <span key={digit}>{digit}</span>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}
