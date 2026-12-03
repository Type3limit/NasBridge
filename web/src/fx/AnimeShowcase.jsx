import { useEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion } from "./env";
import { useSpin } from "./spin";

/*
 * 放映厅 — this season's popular shows on a turning ring of posters with the
 * front one described beside it (recent.design j7bjpwq, Goodflix). Mood chips
 * narrow the ring to one kind of story. The ring advances by itself every few
 * seconds unless the pointer is over it or motion is reduced; drag or use the
 * arrow buttons to turn it, click a poster to bring it to the front.
 */
const POSTER_W = 148;
const GAP = 22;
const ADVANCE_MS = 6500;
const GENERIC_TAGS = /^(TV|TV动画|日本|日本动画|动画|WEB|OVA|剧场版|\d{4}(年)?(\d{1,2}月)?|\d{4}年?\d{1,2}月?)$/;

function moodsOf(items) {
  const counts = new Map();
  for (const item of items) {
    const tags = item.meta_tags?.length ? item.meta_tags : (item.tags || []).slice(0, 8).map(tag => tag.name);
    for (const name of tags) {
      if (!name || GENERIC_TAGS.test(name)) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([name]) => name);
}

function hasMood(item, mood) {
  return (item.meta_tags || []).includes(mood) || (item.tags || []).some(tag => tag.name === mood);
}

function PosterRing({ shows, imageOf, nameOf, focus, onFocus, onOpen }) {
  const stageRef = useRef(null);
  const count = shows.length;
  const step = 360 / count;
  const radius = Math.max(260, Math.round((POSTER_W + GAP) / (2 * Math.tan(Math.PI / count))));
  const spin = useSpin(stageRef, {
    onRest: yaw => {
      const index = (((Math.round(-yaw / step)) % count) + count) % count;
      const aligned = -index * step;
      const off = ((((aligned - yaw) % 360) + 540) % 360) - 180;
      if (Math.abs(off) > 0.5) spin.current?.spinTo(aligned, 0, { duration: 380 });
      else onFocus(index);
    }
  });
  useEffect(() => {
    spin.current?.spinTo(-focus * step, 0, { duration: 750 });
  }, [focus, step, spin]);
  return (
    <div className="fxRing" ref={stageRef} style={{ "--fx-r": `${radius}px` }}>
      <div className="fxRingTrack">
        {shows.map((show, index) => (
          <button
            key={show.id}
            type="button"
            className={`fxPoster${index === focus ? " front" : ""}`}
            style={{ transform: `rotateY(${(index * step).toFixed(3)}deg) translateZ(var(--fx-r))` }}
            onClick={() => (index === focus ? onOpen(show) : onFocus(index))}
            aria-label={index === focus ? `查看 ${nameOf(show)} 的详情` : `转到 ${nameOf(show)}`}
            tabIndex={index === focus ? 0 : -1}
          >
            <img src={imageOf(show, "large")} alt="" draggable="false" decoding="async" />
          </button>
        ))}
      </div>
    </div>
  );
}

export default function AnimeShowcase({ fetchTrending, imageOf, nameOf, onSelectAnime }) {
  const [shows, setShows] = useState(null);
  const [error, setError] = useState("");
  const [mood, setMood] = useState("");
  const [focus, setFocus] = useState(0);
  const [hold, setHold] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchTrending(36)
      .then(result => {
        if (!cancelled) setShows((result?.data || []).filter(item => imageOf(item)));
      })
      .catch(err => {
        if (!cancelled) setError(err.message || "加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, [fetchTrending, imageOf]);

  const moods = useMemo(() => moodsOf(shows || []), [shows]);
  const ring = useMemo(() => {
    const list = (shows || []).filter(item => !mood || hasMood(item, mood));
    return list.slice(0, 24);
  }, [shows, mood]);
  const safeFocus = ring.length ? Math.min(focus, ring.length - 1) : 0;
  const current = ring[safeFocus];

  useEffect(() => {
    if (hold || ring.length < 2 || prefersReducedMotion()) return undefined;
    const timer = setInterval(() => setFocus(value => (value + 1) % ring.length), ADVANCE_MS);
    return () => clearInterval(timer);
  }, [hold, ring.length]);

  if (error) return <div className="animePageCenter animePageError">放映厅加载失败：{error}</div>;
  if (!shows) return <div className="animePageCenter fxHallLoading">正在布置放映厅…</div>;
  if (!shows.length) return <div className="animePageCenter animePageEmpty">本季还没有热门番剧数据</div>;

  const score = current?.rating?.score;
  const tags = current ? (current.meta_tags?.length ? current.meta_tags : (current.tags || []).map(tag => tag.name)).filter(name => !GENERIC_TAGS.test(name)).slice(0, 5) : [];
  const turn = delta => setFocus(value => (value + delta + ring.length) % ring.length);

  return (
    <section className="fxHall" aria-label="放映厅" onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      <div className="fxMoods" role="group" aria-label="按题材筛选">
        {["", ...moods].map(name => (
          <button key={name || "all"} type="button" className={`fxMood${mood === name ? " active" : ""}`} aria-pressed={mood === name} onClick={() => { setMood(name); setFocus(0); }}>
            {name || "全部"}
          </button>
        ))}
      </div>
      <div className="fxHallBody">
        <div className="fxHallStage">
          {ring.length ? (
            <PosterRing key={mood} shows={ring} imageOf={imageOf} nameOf={nameOf} focus={safeFocus} onFocus={setFocus} onOpen={onSelectAnime} />
          ) : (
            <p className="fxHallEmpty">这个题材下暂时没有本季热门。</p>
          )}
          <div className="fxHallNav">
            <button type="button" onClick={() => turn(-1)} disabled={ring.length < 2} aria-label="上一部">‹</button>
            <span>{ring.length ? `${safeFocus + 1} / ${ring.length}` : "0 / 0"}</span>
            <button type="button" onClick={() => turn(1)} disabled={ring.length < 2} aria-label="下一部">›</button>
          </div>
        </div>
        {current ? (
          <article className="fxHallInfo" key={current.id} aria-live="polite">
            <h3>{nameOf(current)}</h3>
            {current.name && current.name !== nameOf(current) ? <p className="fxHallOriginal">{current.name}</p> : null}
            <dl>
              <div><dt>评分</dt><dd>{score ? score.toFixed(1) : "—"}</dd></div>
              <div><dt>排名</dt><dd>{current.rating?.rank ? `#${current.rating.rank}` : "—"}</dd></div>
              <div><dt>开播</dt><dd>{current.date || current.air_date || "—"}</dd></div>
              <div><dt>话数</dt><dd>{current.eps || current.total_episodes || "—"}</dd></div>
            </dl>
            {tags.length ? <ul className="fxHallTags">{tags.map(name => <li key={name}>{name}</li>)}</ul> : null}
            {/* bgm.tv separates paragraphs with blank lines; drop them so the clamp ends on text. */}
            {current.summary ? <p className="fxHallSummary">{current.summary.replace(/\s*\n\s*/g, "\n")}</p> : null}
            <button type="button" className="fxHallOpen" onClick={() => onSelectAnime(current)}>查看详情与放送</button>
          </article>
        ) : null}
      </div>
    </section>
  );
}
