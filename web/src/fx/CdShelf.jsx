import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { prefersReducedMotion } from "./env";
import { useSpin } from "./spin";

/*
 * 唱片架 — the room's playlist as CD cases (recent.design vzs43d0, 3D CD
 * Collection). Four arrangements of the same cases: on a shelf (spines out),
 * in a stack, on a turning ring and on a wall of covers; switching animates
 * the cases from one to the next. Picking a case pulls it out and slides its
 * disc out; the disc turns while that song is playing.
 *
 * A case can be dragged by its record onto the deck's turntable
 * (`dropTargetRef`): past a few pixels the record lifts out and follows the
 * pointer, and letting go over the turntable hands the song to `onPlay`. On
 * the ring a sideways drag still turns the ring; the record lifts out when
 * the drag goes up or down. The caption of a pulled-out case has the same
 * action as a button, for the keyboard.
 */
const LAYOUTS = [["shelf", "书架"], ["stack", "叠放"], ["ring", "环形"], ["wall", "墙面"]];
const MAX_CASES = 24;
const LIFT_AFTER_PX = 5;      // below useSpin's 6, so the record decides before the ring turns
const DROP_SLACK_PX = 14;
const LAND_MS = 280;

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
  if (!props.tracks?.length) {
    return (
      <div className="musicDeckEmpty">
        <span>架子还是空的，点一首歌它就会出现在这里。</span>
        {props.onSearch ? <button type="button" className="musicDeckPrimary" onClick={props.onSearch}>去点一首</button> : null}
      </div>
    );
  }
  return <CdShelfView {...props} />;
}

// The pointer side of dragging a record to the turntable. Listens on the
// window while a press lasts, so the stage's turning sees no part of a drag
// that lifted a record; the release still reaches it, so it lets go too.
function useRecordDrag({ layout, dropTargetRef, onDrop, onDragChange }) {
  const latest = useRef({});
  latest.current = { layout, dropTargetRef, onDrop, onDragChange };
  const [lifted, setLifted] = useState(null);
  const ghostRef = useRef(null);
  const gestureRef = useRef(null);
  const suppressClickUntil = useRef(0);

  useEffect(() => () => {
    gestureRef.current?.stop();
    latest.current.onDragChange?.(null);
  }, []);

  const overTarget = (x, y) => {
    const rect = latest.current.dropTargetRef?.current?.getBoundingClientRect();
    return Boolean(rect) && x >= rect.left - DROP_SLACK_PX && x <= rect.right + DROP_SLACK_PX && y >= rect.top - DROP_SLACK_PX && y <= rect.bottom + DROP_SLACK_PX;
  };

  const press = (event, track) => {
    if (!latest.current.onDrop || event.button !== 0 || gestureRef.current) return;
    const element = event.currentTarget;
    const gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false, over: false, track, origin: element.getBoundingClientRect() };
    const place = (x, y) => {
      const ghost = ghostRef.current;
      if (ghost) ghost.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${gesture.over ? 0.84 : 1})`;
    };
    const move = moveEvent => {
      if (moveEvent.pointerId !== gesture.id) return;
      if (!gesture.active) {
        const dx = moveEvent.clientX - gesture.x;
        const dy = moveEvent.clientY - gesture.y;
        if (Math.abs(dx) + Math.abs(dy) < LIFT_AFTER_PX) return;
        if (latest.current.layout === "ring" && Math.abs(dx) > Math.abs(dy)) {
          stop();
          return;
        }
        gesture.active = true;
        // The release comes back to the case (and through it to the stage).
        element.setPointerCapture?.(gesture.id);
        setLifted({ track, x: moveEvent.clientX, y: moveEvent.clientY });
        latest.current.onDragChange?.({ track, over: false });
      }
      moveEvent.stopPropagation();
      moveEvent.preventDefault();
      const over = overTarget(moveEvent.clientX, moveEvent.clientY);
      if (over !== gesture.over) {
        gesture.over = over;
        latest.current.onDragChange?.({ track, over });
      }
      place(moveEvent.clientX, moveEvent.clientY);
    };
    const release = upEvent => {
      if (upEvent.pointerId !== gesture.id) return;
      finish(gesture.active && overTarget(upEvent.clientX, upEvent.clientY));
    };
    const cancel = cancelEvent => {
      if (cancelEvent.pointerId === gesture.id) finish(false);
    };
    // Escape puts a lifted record back (and does not close the deck too).
    const escape = keyEvent => {
      if (keyEvent.key !== "Escape") return;
      if (gesture.active) {
        keyEvent.stopPropagation();
        keyEvent.preventDefault();
      }
      finish(false);
    };
    function stop() {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", escape, true);
      gestureRef.current = null;
    }
    // The record lands: into the turntable, or back into its case.
    function finish(dropped) {
      stop();
      if (!gesture.active) return;
      suppressClickUntil.current = performance.now() + 350;
      latest.current.onDragChange?.(null);
      const ghost = ghostRef.current;
      const target = dropped ? latest.current.dropTargetRef?.current?.getBoundingClientRect() || gesture.origin : gesture.origin;
      if (ghost && !prefersReducedMotion()) {
        ghost.classList.add("landing");
        ghost.style.transform = `translate3d(${target.left + target.width / 2}px, ${target.top + target.height / 2}px, 0) translate(-50%, -50%) scale(${dropped ? 0.6 : 0.4})`;
        ghost.style.opacity = "0";
        setTimeout(() => setLifted(null), LAND_MS);
      } else {
        setLifted(null);
      }
      if (dropped) latest.current.onDrop(track);
    }
    gesture.stop = stop;
    gestureRef.current = gesture;
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", escape, true);
  };

  // Where the record first lifts from: placed before it shows, then moved by `place`.
  useLayoutEffect(() => {
    if (lifted && ghostRef.current) {
      ghostRef.current.style.transform = `translate3d(${lifted.x}px, ${lifted.y}px, 0) translate(-50%, -50%)`;
    }
  }, [lifted]);

  const ghost = lifted ? createPortal(
    <div ref={ghostRef} className="fxCdGhost" aria-hidden="true">
      <span className="fxCdGhostDisc">
        {lifted.track.coverUrl ? <img src={lifted.track.coverUrl} alt="" draggable="false" /> : <i>♪</i>}
      </span>
    </div>,
    document.body
  ) : null;
  const clickSuppressed = () => performance.now() < suppressClickUntil.current;
  return { press, ghost, liftedId: lifted?.track.id ?? null, clickSuppressed };
}

// Mounted only once there are tracks, so the turning hooks onto a real element.
function CdShelfView({ tracks, currentIndex = -1, playing = false, dropTargetRef = null, onPlay = null, onDragChange = null }) {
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

  const drag = useRecordDrag({ layout, dropTargetRef, onDrop: onPlay, onDragChange });

  const ringStep = 360 / cases.length;
  const ringRadius = Math.max(120, Math.round(52 / Math.tan(Math.PI / cases.length)));
  const open = cases.find(entry => entry.track.id === openId) || null;
  // On the ring the rig itself turns, so the pulled-out case undoes that turn.
  const openTransform = layout === "ring"
    ? "rotateY(calc(var(--fx-yaw) * -1)) translate3d(-34px, -6px, calc(var(--fx-ring) + 150px))"
    : "translate3d(-34px, -6px, 150px) rotateY(0deg)";
  const statusText = { now: playing ? "正在播放" : "当前曲目（已暂停）", next: "排队中", played: "已播放，循环时会再放" };
  const canDrag = Boolean(onPlay && dropTargetRef);

  return (
    <div className="musicDeckPane fxCdPane">
      <div className="fxCdLayouts" role="group" aria-label="摆放方式">
        {LAYOUTS.map(([key, label]) => (
          <button key={key} type="button" className={`fxCdLayout${layout === key ? " active" : ""}`} aria-pressed={layout === key} onClick={() => { setLayout(key); setOpenId(null); }}>{label}</button>
        ))}
      </div>
      <div className={`fxCdStage layout-${layout}${open ? " hasOpen" : ""}${canDrag ? " canLift" : ""}`} ref={stageRef} style={{ "--fx-ring": `${ringRadius}px` }}>
        <div className="fxCdRig">
          {cases.map(({ track, status }, index) => {
            const isOpen = track.id === openId;
            return (
              <button
                key={track.id}
                type="button"
                className={`fxCd ${status}${isOpen ? " open" : ""}${status === "now" && playing ? " spinning" : ""}${drag.liftedId === track.id ? " lifted" : ""}`}
                style={{ transform: isOpen ? openTransform : placement(layout, index, cases.length, ringStep), zIndex: isOpen ? 50 : undefined }}
                onPointerDown={canDrag && status !== "now" ? event => drag.press(event, track) : undefined}
                onClick={() => {
                  if (drag.clickSuppressed()) return;
                  setOpenId(isOpen ? null : track.id);
                }}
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
            {onPlay && open.status !== "now" ? <button type="button" className="fxCdPlay" onClick={() => onPlay(open.track)}>放上唱片机</button> : null}
          </>
        ) : (
          <span>{cases.length} 张唱片 · {canDrag ? "把唱片拖到上面的唱片机就换成这首" : "点一张把它抽出来"}{layout === "ring" ? " · 左右拖动转盘" : ""}</span>
        )}
      </div>
      {drag.ghost}
    </div>
  );
}
