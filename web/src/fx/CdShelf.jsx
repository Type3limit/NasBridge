import { useMemo, useRef, useState } from "react";
import { useSpin } from "./spin";

/*
 * 唱片架 — the room's playlist as CD cases (recent.design vzs43d0, 3D CD
 * Collection). Four arrangements of the same cases: on a shelf (spines out),
 * in a stack, on a turning ring and on a wall of covers; switching animates
 * the cases from one to the next. Picking a case pulls it out and slides its
 * disc out; the disc turns while that song is playing.
 */
const LAYOUTS = [["shelf", "书架"], ["stack", "叠放"], ["ring", "环形"], ["wall", "墙面"]];
const MAX_CASES = 24;

function placement(layout, index, count, ringStep) {
  const mid = (count - 1) / 2;
  if (layout === "shelf") return `translate3d(${((index - mid) * 15).toFixed(1)}px, 0, 0) rotateY(76deg)`;
  if (layout === "stack") return `translate3d(${(Math.sin(index * 2.3) * 7).toFixed(1)}px, ${((index - mid) * 7).toFixed(1)}px, ${(-index * 2).toFixed(1)}px) rotateX(68deg) rotateZ(${(Math.sin(index * 1.7) * 7).toFixed(1)}deg)`;
  if (layout === "ring") return `rotateY(${(index * ringStep).toFixed(2)}deg) translateZ(var(--fx-ring))`;
  const cols = 6;
  const rows = Math.ceil(count / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  return `translate3d(${((col - (cols - 1) / 2) * 58).toFixed(1)}px, ${((row - (rows - 1) / 2) * 58).toFixed(1)}px, 0) scale(.54)`;
}

export default function CdShelf(props) {
  if (!props.tracks?.length) return <div className="musicDeckEmpty"><span>架子还是空的，点一首歌它就会出现在这里。</span></div>;
  return <CdShelfView {...props} />;
}

// Mounted only once there are tracks, so the turning hooks onto a real element.
function CdShelfView({ tracks, currentIndex = -1, playing = false }) {
  const [layout, setLayout] = useState("shelf");
  const [openId, setOpenId] = useState(null);
  const stageRef = useRef(null);
  useSpin(stageRef, { drift: layout === "ring" && !openId ? 9 : 0 });

  // Now playing first, then what is queued, then what already played.
  const cases = useMemo(() => {
    const now = tracks[currentIndex];
    const ordered = [...(now ? [now] : []), ...tracks.slice(currentIndex + 1), ...tracks.slice(0, Math.max(0, currentIndex))];
    return ordered.slice(0, MAX_CASES).map(track => ({ track, status: track === now ? "now" : tracks.indexOf(track) > currentIndex ? "next" : "played" }));
  }, [tracks, currentIndex]);

  const ringStep = 360 / cases.length;
  const ringRadius = Math.max(120, Math.round(52 / Math.tan(Math.PI / cases.length)));
  const open = cases.find(entry => entry.track.id === openId) || null;
  // On the ring the rig itself turns, so the pulled-out case undoes that turn.
  const openTransform = layout === "ring"
    ? "rotateY(calc(var(--fx-yaw) * -1)) translate3d(-34px, -6px, calc(var(--fx-ring) + 150px))"
    : "translate3d(-34px, -6px, 150px) rotateY(0deg)";
  const statusText = { now: playing ? "正在播放" : "当前曲目（已暂停）", next: "排队中", played: "已播放，循环时会再放" };

  return (
    <div className="musicDeckPane fxCdPane">
      <div className="fxCdLayouts" role="group" aria-label="摆放方式">
        {LAYOUTS.map(([key, label]) => (
          <button key={key} type="button" className={`fxCdLayout${layout === key ? " active" : ""}`} aria-pressed={layout === key} onClick={() => { setLayout(key); setOpenId(null); }}>{label}</button>
        ))}
      </div>
      <div className={`fxCdStage layout-${layout}${open ? " hasOpen" : ""}`} ref={stageRef} style={{ "--fx-ring": `${ringRadius}px` }}>
        <div className="fxCdRig">
          {cases.map(({ track, status }, index) => {
            const isOpen = track.id === openId;
            return (
              <button
                key={track.id}
                type="button"
                className={`fxCd ${status}${isOpen ? " open" : ""}${status === "now" && playing ? " spinning" : ""}`}
                style={{ transform: isOpen ? openTransform : placement(layout, index, cases.length, ringStep), zIndex: isOpen ? 50 : undefined }}
                onClick={() => setOpenId(isOpen ? null : track.id)}
                aria-label={`${track.title}${track.artist ? `，${track.artist}` : ""}，${statusText[status]}`}
                aria-pressed={isOpen}
              >
                <span className="fxCdDisc" aria-hidden="true" />
                <span className="fxCdFront" aria-hidden="true">
                  {track.coverUrl ? <img src={track.coverUrl} alt="" draggable="false" decoding="async" /> : <i>♪</i>}
                </span>
                <span className="fxCdBack" aria-hidden="true" />
                <span className="fxCdSpine" aria-hidden="true"><b>{track.title}</b></span>
                <span className="fxCdEdge" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>
      <div className="fxCdCaption" aria-live="polite">
        {open ? (
          <>
            <strong>{open.track.title}</strong>
            <span>{[open.track.artist, open.track.submittedBy ? `${open.track.submittedBy} 点的` : "", statusText[open.status]].filter(Boolean).join(" · ")}</span>
          </>
        ) : (
          <span>{cases.length} 张唱片 · 点一张把它抽出来{layout === "ring" ? " · 可以拖动转盘" : ""}</span>
        )}
      </div>
    </div>
  );
}
