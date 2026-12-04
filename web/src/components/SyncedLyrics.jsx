import { useEffect, useMemo, useRef, useState } from "react";
import { activeLineIndex, parseLyrics, playbackPosition } from "./lyrics";

const FOLLOW_PAUSE_MS = 6000;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

// The index of the line being sung, from the player's clock
// ({ position, at, playing, duration, maxAhead }, `at` in performance.now()
// time). One timeout waits for the next line, so nothing runs per frame; a new
// clock (each state update or audio tick) and a return to the tab re-sync it.
// A line beyond the clock's reach waits for the next clock instead.
// The index is kept with the lyrics it was found in: when the song changes,
// the old song's line (which may be past the end of the new lyrics) is not
// handed out for the new one; it is -1 until the new song's line is found.
export function useActiveLine(parsed, clock) {
  const [active, setActive] = useState({ parsed: null, index: -1 });
  useEffect(() => {
    if (!parsed.timed) {
      return undefined;
    }
    let timer = 0;
    const update = () => {
      clearTimeout(timer);
      const seconds = playbackPosition(clock, performance.now());
      const index = activeLineIndex(parsed.lines, seconds);
      setActive(current => (current.parsed === parsed && current.index === index ? current : { parsed, index }));
      const next = parsed.lines[index + 1];
      const reach = Number.isFinite(clock?.maxAhead) ? (Number(clock.position) || 0) + clock.maxAhead : Infinity;
      if (clock?.playing && next && next.time <= reach) {
        timer = setTimeout(update, (next.time - seconds) * 1000 + 20);
      }
    };
    update();
    const onVisible = () => {
      if (!document.hidden) update();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [parsed, clock]);
  return active.parsed === parsed ? active.index : -1;
}

/*
 * The deck's lyrics in time with the song: the line being sung is lit and
 * kept a little above the middle of the pane. Scrolling by hand stops the
 * follow for a few seconds, or until 回到当前. Lyrics without stamps are
 * shown as they are.
 */
export default function SyncedLyrics({ text, clock, trackKey = "", className = "" }) {
  const parsed = useMemo(() => parseLyrics(text), [text]);
  const active = useActiveLine(parsed, clock);
  const paneRef = useRef(null);
  const resumeRef = useRef(0);
  const [following, setFollowing] = useState(true);

  useEffect(() => () => clearTimeout(resumeRef.current), []);

  // A new song starts at the top, following.
  useEffect(() => {
    clearTimeout(resumeRef.current);
    setFollowing(true);
    if (paneRef.current) paneRef.current.scrollTop = 0;
  }, [trackKey]);

  useEffect(() => {
    const pane = paneRef.current;
    const line = active >= 0 ? pane?.querySelector(`[data-line="${active}"]`) : null;
    if (!following || !line) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    pane.scrollTo({ top: Math.max(0, line.offsetTop + line.offsetHeight / 2 - pane.clientHeight * 0.42), behavior: reduce ? "auto" : "smooth" });
  }, [active, following]);

  const pauseFollow = () => {
    if (!parsed.timed) return;
    setFollowing(false);
    clearTimeout(resumeRef.current);
    resumeRef.current = setTimeout(() => setFollowing(true), FOLLOW_PAUSE_MS);
  };
  const resume = () => {
    clearTimeout(resumeRef.current);
    setFollowing(true);
  };

  if (!parsed.lines.length) {
    return <div className={className}><p className="lyricsNote">当前曲目没有可用歌词。</p></div>;
  }
  return (
    <div
      ref={paneRef}
      className={`${className} lyricsPane${parsed.timed ? " timed" : ""}`}
      onWheel={pauseFollow}
      onTouchMove={pauseFollow}
      onKeyDown={(event) => { if (SCROLL_KEYS.has(event.key)) pauseFollow(); }}
      onPointerDown={(event) => { if (event.target === event.currentTarget) pauseFollow(); }}
    >
      {parsed.timed ? null : <p className="lyricsNote">这首歌的歌词没有时间轴，不能跟着播放滚动。</p>}
      <ol className="lyricsLines">
        {parsed.lines.map((line, index) => (
          <li
            key={index}
            data-line={index}
            className={parsed.timed ? (index === active ? "is-active" : index < active ? "is-past" : "") : undefined}
            aria-current={index === active ? "true" : undefined}
          >
            {line.text || (parsed.timed ? "♪" : " ")}
          </li>
        ))}
      </ol>
      {parsed.timed && !following && active >= 0 ? <button type="button" className="lyricsBack" onClick={resume}>回到当前</button> : null}
    </div>
  );
}
