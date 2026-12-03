import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSpin } from "./spin";

/*
 * Pictures on a sphere you can turn (recent.design mkozhk7, 3D Image Globe;
 * 6wmr7uw, Nothing to Watch). CSS 3D with plain <img>, because the poster
 * and thumbnail hosts do not all allow canvas reads. Items sit on a
 * Fibonacci sphere and face outward; focusing one (Tab) turns it to the
 * front. Two uses: the explorer's globe view (pictures, and videos that have
 * a thumbnail, marked with a play sign), and the anime page's "今天看什么" draw.
 */
const GOLDEN = 137.508;

function spherePoints(count) {
  return Array.from({ length: count }, (_, index) => {
    const y = 1 - (2 * (index + 0.5)) / count;
    return { lon: (index * GOLDEN) % 360, lat: (Math.asin(y) * 180) / Math.PI };
  });
}

export function SphereGallery({ items, radius = 250, card = 92, picked = null, drift = 6, onOpen, spinRef, label }) {
  const stageRef = useRef(null);
  const points = useMemo(() => spherePoints(items.length), [items.length]);
  const spin = useSpin(stageRef, { drift, pitch: true });
  useEffect(() => {
    if (spinRef) spinRef.current = { spin, points };
  });
  const face = index => spin.current?.spinTo(-points[index].lon, -points[index].lat, { duration: 650 });
  return (
    <div className="fxSphere" ref={stageRef} style={{ "--fx-r": `${radius}px`, "--fx-card": `${card}px` }} role="group" aria-label={label}>
      <div className="fxSphereBall">
        {items.map((item, index) => (
          <button
            key={item.key}
            type="button"
            className={`fxSphereCard${picked === index ? " picked" : ""}`}
            style={{ transform: `rotateY(${points[index].lon.toFixed(2)}deg) rotateX(${points[index].lat.toFixed(2)}deg) translateZ(var(--fx-r))` }}
            onFocus={event => {
              if (event.currentTarget.matches(":focus-visible")) face(index);
            }}
            onClick={() => onOpen?.(item, index)}
            aria-label={item.label}
          >
            <span className="fxSphereFace">
              <img src={item.src} alt="" draggable="false" decoding="async" />
              {item.video ? <span className="fxSpherePlay" aria-hidden="true" /> : null}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* Explorer: the pictures and videos of the current folder that have a thumbnail, when there are enough. */
export function ExplorerGlobe({ entries, thumbMap, getThumbKey, isImage, isVideo, onOpen, onExit }) {
  const isMedia = mimeType => isImage(mimeType) || isVideo(mimeType);
  const items = useMemo(() => entries
    .filter(entry => entry.kind !== "folder" && (isImage(entry.file?.mimeType) || isVideo(entry.file?.mimeType)) && thumbMap[getThumbKey(entry.file)]?.url)
    .slice(0, 60)
    .map(entry => {
      const video = isVideo(entry.file.mimeType);
      return { key: entry.key, src: thumbMap[getThumbKey(entry.file)].url, label: `${video ? "播放" : "预览"} ${entry.file.name}`, file: entry.file, video };
    }), [entries, thumbMap, getThumbKey, isImage, isVideo]);
  const mediaCount = entries.filter(entry => entry.kind !== "folder" && isMedia(entry.file?.mimeType)).length;
  if (items.length < 6) {
    // Thumbnails arrive a few at a time; say so while there are enough on the way.
    const loading = mediaCount >= 6;
    return (
      <div className={`fxGlobeEmpty${loading ? " loading" : ""}`}>
        <p>{loading
          ? `正在载入缩略图：${items.length} / ${Math.min(mediaCount, 60)} 张，凑够 6 张就排成球形。`
          : "这个目录里的图片和视频不到 6 个，球形相册放不下。换一个图片或视频多的目录再试。"}</p>
        <button type="button" className="fxGlobeBack" onClick={onExit}>回到网格</button>
      </div>
    );
  }
  const radius = Math.round(Math.min(300, 130 + items.length * 3.2));
  return (
    <div className="fxGlobeView">
      <SphereGallery items={items} radius={radius} card={items.length > 36 ? 78 : 92} onOpen={item => onOpen(item.file)} label="球形相册：拖动转动，点击图片预览、点击视频播放" />
      <p className="fxGlobeHint">拖动转动相册，点击图片预览、点击视频播放；共 {items.length} 项</p>
    </div>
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

function TonightDraw({ fetchCalendar, fetchTrending, imageOf, nameOf, onPick, onClose }) {
  const [shows, setShows] = useState(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(null);
  const [drawing, setDrawing] = useState(false);
  const sphere = useRef(null);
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
      if (list.length) setShows(list);
      else setError("没拿到今天的放送和本季热门，稍后再试。");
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
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const draw = () => {
    const ref = sphere.current;
    if (!ref?.spin.current || !shows?.length) return;
    const next = Math.floor(Math.random() * shows.length);
    setPicked(null);
    setDrawing(true);
    ref.spin.current.spinTo(-ref.points[next].lon, -ref.points[next].lat, {
      duration: 2600,
      turns: 2,
      done: () => {
        setDrawing(false);
        setPicked(next);
      }
    });
  };

  const items = useMemo(() => (shows || []).map(item => ({ key: String(item.id), src: imageOf(item, "medium"), label: nameOf(item), item })), [shows, imageOf, nameOf]);
  // Fit the ball to the screen it opens on.
  const [radius] = useState(() => Math.round(Math.max(110, Math.min(230, (Math.min(window.innerWidth, 880) - 80) / 2 - 42, (window.innerHeight - 300) / 2 - 50))));
  const choice = picked !== null && shows ? shows[picked] : null;
  const score = choice?.rating?.score;

  return (
    <div className="fxTonight" role="dialog" aria-modal="true" aria-label="今天看什么">
      <div className="fxTonightPanel">
        <header>
          <div>
            <h2>今天看什么</h2>
            <p>从今天放送和本季热门里抽一部。也可以直接拖动球，点任意一张海报。</p>
          </div>
          <button ref={closeRef} type="button" className="fxTonightClose" onClick={onClose}>关闭</button>
        </header>
        <div className="fxTonightStage">
          {items.length ? (
            <SphereGallery items={items} radius={radius} card={radius < 180 ? 64 : 84} picked={picked} drift={drawing ? 0 : 5} spinRef={sphere} onOpen={(_, index) => setPicked(index)} label="番剧海报球" />
          ) : (
            <p className="fxTonightStatus">{error || "正在取今天的放送…"}</p>
          )}
        </div>
        <footer>
          {choice ? (
            <div className="fxTonightChoice" aria-live="polite">
              <strong>{nameOf(choice)}</strong>
              <span>{[score ? `评分 ${score.toFixed(1)}` : "", choice.air_date || choice.date || ""].filter(Boolean).join(" · ")}</span>
            </div>
          ) : (
            <div className="fxTonightChoice muted" aria-live="polite">{drawing ? "正在抽…" : `${items.length || "–"} 部候选`}</div>
          )}
          <div className="fxTonightActions">
            {choice ? <button type="button" className="fxTonightSecondary" onClick={() => onPick(choice)}>查看详情</button> : null}
            <button type="button" className="fxTonightPrimary" onClick={draw} disabled={!items.length || drawing}>{choice ? "再抽一次" : "抽一部"}</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
