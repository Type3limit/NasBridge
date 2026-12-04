import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { prefersReducedMotion } from "./env";
import { useIsMobile } from "../hooks/useIsMobile";
import { dealRows, fitCover, fitRows, settleItems } from "./coverWallLayout.js";

/*
 * A cover wall (Apple Music on a foldable phone): the chosen item large at the
 * top over a wash of its own colors, the rest drifting by below in rows that
 * run opposite ways. A tile brings its item up top (double-click opens it);
 * a row stops under the pointer, goes back to its start for the keyboard, and
 * the whole wall stops while it is off screen. With reduced motion the rows
 * stand still and scroll by hand.
 * Given a box of fixed height (fit), the wall fills it: the cover takes about
 * two fifths of the height (the text beside it keeps to that height, so the
 * rows stay put whichever item is up top) and the rows share the rest.
 * Two uses: the explorer's 画廊 view (pictures, and videos with a thumbnail)
 * and the anime page's "今天看什么" draw.
 */
const GAP = 12;
// Drift speeds of the rows, in px per second.
const SPEEDS = [26, 34, 22, 30];
// A box's content size (padding left out) and the tile size its stylesheet sets, followed as they change.
function useContentBox(ref) {
  const [box, setBox] = useState({ width: 0, height: 0, tile: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const measure = () => {
      const style = getComputedStyle(node);
      const next = {
        width: Math.round(node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
        height: Math.round(node.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)),
        tile: parseFloat(style.getPropertyValue("--wall-tile")) || 112
      };
      setBox(current => (current.width === next.width && current.height === next.height && current.tile === next.tile ? current : next));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [ref]);
  return box;
}

function useOnScreen(ref) {
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(entries => setOnScreen(entries.some(entry => entry.isIntersecting)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return onScreen;
}

export function CoverWall({ items, selected, onSelect, onOpen, renderInfo, fit = null, rolling = false, className = "", label }) {
  const wallRef = useRef(null);
  const rowsRef = useRef(null);
  const box = useContentBox(wallRef);
  const rowsBox = useContentBox(rowsRef);
  const onScreen = useOnScreen(wallRef);
  const [still] = useState(() => prefersReducedMotion());
  const current = items[selected] || items[0] || null;
  const cover = fit && box.height > 0 ? fitCover(box, fit) : 0;
  const fitted = cover && rowsBox.height > 0 ? { cover, feature: Math.round(cover * fit.tall), ...fitRows(rowsBox.height, fit) } : null;
  const rows = fitted ? fitted.rows : 3;
  const tile = fitted ? fitted.tile : box.tile || 112;
  const width = box.width;

  // Rows dealt again (other items, another row count) come in fresh, fading in, rather than jumping along.
  const deal = useMemo(() => `${rows}:${items.map(item => item.key).join("|")}`, [items, rows]);
  const tracks = useMemo(() => {
    const step = tile + GAP;
    // Each half of a drifting row is at least as wide as the row, so the loop never shows its seam.
    const perHalf = Math.max(4, Math.ceil(width / step) + 2);
    const seen = new Set();
    return dealRows(items, rows).map((rowItems, row) => {
      let half = rowItems;
      if (!still) {
        while (half.length < perHalf) half = [...half, ...rowItems];
      }
      const tiles = (still ? half : [...half, ...half]).map((item, position) => {
        const first = !seen.has(item.key);
        seen.add(item.key);
        return { item, key: `${item.key}:${position}`, first };
      });
      return { tiles, seconds: (half.length * step) / SPEEDS[row % SPEEDS.length], reverse: row % 2 === 1 };
    });
  }, [items, rows, width, tile, still]);

  // A tile reached by keyboard: its row stands still at its start (fx.css), so scroll the tile to the middle.
  const revealTile = event => {
    const row = event.currentTarget;
    const tileNode = event.target;
    if (still || !tileNode.matches?.(".fxWallTile")) return;
    if (!tileNode.matches(":focus-visible")) {
      // Reached by pointer (after the keyboard, maybe): the row drifts again from its start.
      row.scrollLeft = 0;
      return;
    }
    requestAnimationFrame(() => {
      if (document.activeElement !== tileNode) return;
      const rowBox = row.getBoundingClientRect();
      const tileBox = tileNode.getBoundingClientRect();
      row.scrollLeft += tileBox.left - rowBox.left - (rowBox.width - tileBox.width) / 2;
    });
  };
  const settleRow = event => {
    if (!still && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.scrollLeft = 0;
  };

  if (!current) return null;
  return (
    <div
      ref={wallRef}
      className={`fxWall${fit ? " fit" : ""}${still ? " still" : ""}${onScreen ? "" : " idle"}${rolling ? " rolling" : ""} ${className}`.trim()}
      style={fitted ? { "--wall-tile": `${fitted.tile}px`, "--wall-cover": `${fitted.cover}px`, "--wall-feature": `${fitted.feature}px` } : undefined}
      role="group"
      aria-label={label}
    >
      <div className="fxWallFeature">
        <div className="fxWallAmbient" aria-hidden="true">
          <img key={current.key} src={current.src} alt="" draggable="false" />
        </div>
        <button
          type="button"
          className="fxWallCover"
          key={current.key}
          onClick={() => onOpen?.(selected)}
          aria-label={current.label}
          tabIndex={onOpen ? 0 : -1}
          style={current.cover && current.cover !== current.src ? { backgroundImage: `url(${JSON.stringify(current.src)})` } : undefined}
        >
          {/* The larger picture shows over the tile's own, which is loaded already; not while the draw rolls through. */}
          <img src={rolling ? current.src : current.cover || current.src} alt="" draggable="false" />
          {current.video ? <span className="fxWallPlay" aria-hidden="true" /> : null}
        </button>
        <div className="fxWallInfo">{renderInfo(current)}</div>
      </div>
      <div className="fxWallRows" ref={rowsRef}>
        {tracks.map((track, row) => (
          <div key={`${deal}:${row}`} className="fxWallRow" onFocus={revealTile} onBlur={settleRow}>
            <div className={`fxWallTrack${track.reverse ? " reverse" : ""}`} style={{ animationDuration: `${track.seconds.toFixed(1)}s` }}>
              {track.tiles.map(({ item, key, first }) => (
                <button
                  key={key}
                  type="button"
                  className={`fxWallTile${item.index === selected ? " selected" : ""}`}
                  tabIndex={first ? 0 : -1}
                  aria-hidden={first ? undefined : true}
                  aria-label={item.label}
                  aria-pressed={item.index === selected}
                  onClick={() => onSelect(item.index)}
                  onDoubleClick={() => onOpen?.(item.index)}
                >
                  <img src={item.src} alt="" draggable="false" decoding="async" />
                  {item.video ? <span className="fxWallPlay" aria-hidden="true" /> : null}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// A show's summary beside the cover: as many whole lines as the room left there
// allows (it gives way first in a fitted wall), up to three, or none.
function WallSummary({ text }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const fit = () => {
      node.style.removeProperty("-webkit-line-clamp");
      node.style.removeProperty("display");
      const lineHeight = parseFloat(getComputedStyle(node).lineHeight) || 21;
      const lines = Math.min(3, Math.floor((node.clientHeight + 1) / lineHeight));
      if (lines < 1) node.style.setProperty("display", "none");
      else node.style.setProperty("-webkit-line-clamp", String(lines));
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(node.parentElement);
    return () => observer?.disconnect();
  }, [text]);
  return <p ref={ref} className="fxWallSummary">{text}</p>;
}

/* Explorer 画廊: the pictures and videos of the current folder that have a thumbnail. */
const EXPLORER_FIT = { tall: 1, minTile: 88, maxTile: 170, maxRows: 4, minCover: 190, maxCover: 340 };
const POSTER_FIT = { tall: 1.5, minTile: 64, maxTile: 112, maxRows: 3, minCover: 140, maxCover: 240 };

// The items to show: a folder that is filling up with thumbnails takes the new
// ones after a quiet moment, so its rows are not dealt again at every one.
function useSettledItems(items) {
  const [shown, setShown] = useState(items);
  const latest = useRef(items);
  latest.current = items;
  const plan = settleItems(shown, items);
  // While filling, wait on what the folder holds rather than on each new list of it:
  // the explorer makes a new one every few seconds, and at every thumbnail anywhere.
  const waitingFor = plan === "later" ? items.map(item => item.key).join("|") : items;
  useEffect(() => {
    if (plan === "same") return undefined;
    if (plan === "now") {
      setShown(latest.current);
      return undefined;
    }
    const timer = setTimeout(() => setShown(latest.current), 1500);
    return () => clearTimeout(timer);
  }, [plan, waitingFor]);
  return plan === "now" ? items : shown;
}

export function ExplorerWall({ entries, thumbMap, getThumbKey, isImage, isVideo, metaOf, onOpen, onExit }) {
  // On a phone the explorer scrolls with the page, so the wall keeps its own size.
  const mobile = useIsMobile();
  const found = useMemo(() => entries
    .filter(entry => entry.kind !== "folder" && (isImage(entry.file?.mimeType) || isVideo(entry.file?.mimeType)) && thumbMap[getThumbKey(entry.file)]?.url)
    .slice(0, 80)
    .map((entry, index) => {
      const video = isVideo(entry.file.mimeType);
      return { key: entry.key, src: thumbMap[getThumbKey(entry.file)].url, label: `${video ? "播放" : "预览"} ${entry.file.name}`, file: entry.file, video, index };
    }), [entries, thumbMap, getThumbKey, isImage, isVideo]);
  const items = useSettledItems(found);
  // Kept by file, so the choice stays put while more thumbnails arrive.
  const [selectedKey, setSelectedKey] = useState("");
  const selected = Math.max(0, items.findIndex(item => item.key === selectedKey));
  const mediaCount = entries.filter(entry => entry.kind !== "folder" && (isImage(entry.file?.mimeType) || isVideo(entry.file?.mimeType))).length;
  if (items.length < 4) {
    // Thumbnails arrive a few at a time; say so while there are enough on the way.
    const loading = mediaCount >= 4;
    return (
      <div className={`fxWallEmpty${loading ? " loading" : ""}`}>
        <p>{loading
          ? `正在载入缩略图：${items.length} / ${Math.min(mediaCount, 80)} 张，凑够 4 张就摆上画廊。`
          : "这个目录里的图片和视频不到 4 个，画廊摆不起来。换一个图片或视频多的目录再试。"}</p>
        <button type="button" className="fxWallBack" onClick={onExit}>回到网格</button>
      </div>
    );
  }
  const step = delta => setSelectedKey(items[(selected + delta + items.length) % items.length].key);
  return (
    <CoverWall
      className="fxExplorerWall"
      fit={mobile ? null : EXPLORER_FIT}
      items={items}
      selected={selected}
      onSelect={index => setSelectedKey(items[index].key)}
      onOpen={index => onOpen(items[index].file)}
      label="画廊：点一张放到上面，双击或点大图打开"
      renderInfo={item => (
        <>
          <span className="fxWallKicker">{item.video ? "视频" : "图片"} · {selected + 1} / {items.length}</span>
          <h3 className="fxWallTitle" title={item.file.name}>{item.file.name}</h3>
          {metaOf ? <p className="fxWallMeta">{metaOf(item.file)}</p> : null}
          <div className="fxWallActions">
            <button type="button" className="fxWallPrimary" onClick={() => onOpen(item.file)}>{item.video ? "播放" : "预览"}</button>
            <button type="button" className="fxWallStep" onClick={() => step(-1)} aria-label="上一个">‹</button>
            <button type="button" className="fxWallStep" onClick={() => step(1)} aria-label="下一个">›</button>
          </div>
        </>
      )}
    />
  );
}

/* Anime: "今天看什么" — draw one show from today's airing list and this season's popular ones. */
export function AnimeTonight({ fetchCalendar, fetchTrending, imageOf, nameOf, onPick }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="animePageTab fxTonightButton" onClick={() => setOpen(true)}>今天看什么</button>
      {open ? createPortal(<TonightDraw fetchCalendar={fetchCalendar} fetchTrending={fetchTrending} imageOf={imageOf} nameOf={nameOf} onPick={item => { setOpen(false); onPick(item); }} onClose={() => setOpen(false)} />, document.body) : null}
    </>
  );
}

// The draw's roulette: the cover changes fast, then slower and slower onto the pick.
const ROLL_STEPS = 18;
const rollDelay = step => 45 + step * step * 1.1;

function TonightDraw({ fetchCalendar, fetchTrending, imageOf, nameOf, onPick, onClose }) {
  const [shows, setShows] = useState(null);
  const [airingToday, setAiringToday] = useState(() => new Set());
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const [rolling, setRolling] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const timers = useRef([]);
  const closeRef = useRef(null);
  const closeHandler = useRef(onClose);
  closeHandler.current = onClose;

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([fetchCalendar(), fetchTrending(30)]).then(([calendar, trending]) => {
      if (cancelled) return;
      const todayId = new Date().getDay() || 7;
      const today = calendar.status === "fulfilled" ? calendar.value?.find(day => day.weekday?.id === todayId)?.items || [] : [];
      const popular = trending.status === "fulfilled" ? trending.value?.data || [] : [];
      const seen = new Set();
      const list = [...today, ...popular].filter(item => {
        if (!item?.id || seen.has(item.id) || !imageOf(item)) return false;
        seen.add(item.id);
        return true;
      }).slice(0, 36);
      if (list.length) {
        setShows(list);
        setAiringToday(new Set(today.map(item => item?.id)));
      } else {
        setError("没拿到今天的放送和本季热门，稍后再试。");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fetchCalendar, fetchTrending, imageOf]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = event => {
      if (event.key === "Escape") closeHandler.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      timers.current.forEach(clearTimeout);
    };
  }, []);

  const items = useMemo(() => (shows || []).map((show, index) => ({ key: String(show.id), src: imageOf(show, "medium"), cover: imageOf(show, "common"), label: nameOf(show), show, index })), [shows, imageOf, nameOf]);

  const draw = () => {
    if (!items.length || rolling) return;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const pick = items.length > 1 ? (selected + 1 + Math.floor(Math.random() * (items.length - 1))) % items.length : 0;
    setDrawn(false);
    if (prefersReducedMotion()) {
      setSelected(pick);
      setDrawn(true);
      return;
    }
    setRolling(true);
    let at = 0;
    let last = selected;
    for (let step = 0; step < ROLL_STEPS; step += 1) {
      at += rollDelay(step);
      const final = step === ROLL_STEPS - 1;
      let next = pick;
      if (!final && items.length > 2) {
        do {
          next = Math.floor(Math.random() * items.length);
        } while (next === last || next === pick);
      }
      last = next;
      timers.current.push(setTimeout(() => {
        setSelected(next);
        if (final) {
          setRolling(false);
          setDrawn(true);
        }
      }, at));
    }
  };

  return (
    <div
      className="fxTonight"
      role="dialog"
      aria-modal="true"
      aria-label="今天看什么"
      onKeyDown={event => {
        // Keys in the dialog stay in it: the page behind may act on them (the living room plays a file on Enter).
        event.stopPropagation();
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="fxTonightPanel">
        <header>
          <div>
            <h2>今天看什么</h2>
            <p>从今天放送和本季热门里抽一部，也可以直接点下面的海报。</p>
          </div>
          <button ref={closeRef} type="button" className="fxTonightClose" onClick={onClose}>关闭</button>
        </header>
        {items.length ? (
          <CoverWall
            className="fxTonightWall"
            items={items}
            selected={selected}
            fit={POSTER_FIT}
            rolling={rolling}
            onSelect={index => {
              if (rolling) return;
              setSelected(index);
              setDrawn(false);
            }}
            onOpen={index => {
              if (!rolling) onPick(items[index].show);
            }}
            label="番剧海报墙"
            renderInfo={item => {
              const show = item.show;
              const score = show.rating?.score;
              const original = show.name && show.name !== nameOf(show) ? show.name : "";
              return (
                <>
                  <span className={`fxWallKicker${drawn ? " drawn" : ""}`} aria-live="polite">
                    {rolling ? "正在抽…" : drawn ? "今天就看这部" : airingToday.has(show.id) ? "今天放送" : "本季热门"}
                  </span>
                  <h3 className="fxWallTitle" title={nameOf(show)}>{nameOf(show)}</h3>
                  {original ? <p className="fxWallSub">{original}</p> : null}
                  <p className="fxWallMeta">{[score ? `评分 ${Number(score).toFixed(1)}` : "", show.air_date || show.date || ""].filter(Boolean).join(" · ") || " "}</p>
                  {show.summary ? <WallSummary text={show.summary} /> : null}
                  <div className="fxWallActions">
                    <button type="button" className="fxTonightPrimary" onClick={draw} disabled={rolling}>{drawn ? "再抽一次" : "抽一部"}</button>
                    <button type="button" className="fxTonightSecondary" onClick={() => onPick(show)} disabled={rolling}>查看详情</button>
                  </div>
                </>
              );
            }}
          />
        ) : (
          <p className="fxTonightStatus">{error || "正在取今天的放送…"}</p>
        )}
      </div>
    </div>
  );
}
