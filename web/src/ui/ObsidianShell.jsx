import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import ScrambleText from "../fx/ScrambleText";

/*
 * Obsidian shell: the frame around every module.
 *
 * Wordmark (top left), a status capsule (top centre: nodes online, a line
 * that rotates through the live counts, the time), the actions cluster (top
 * right, built by App), and the navigation dock: a glass column down the left
 * side, level with the module slab, with a lens of amber light that slides to
 * the active module and a slot at its foot where the jukebox record sits.
 * The light field (fx/LightField.jsx) sits under all of it.
 */

export function BridgeGlyph({ className = "" }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={`obsGlyph ${className}`} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="2" y1="6" x2="30" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--prism-c)" }} />
          <stop offset=".45" style={{ stopColor: "var(--prism-v)" }} />
          <stop offset=".75" style={{ stopColor: "var(--prism-m)" }} />
          <stop offset="1" style={{ stopColor: "var(--brand)" }} />
        </linearGradient>
      </defs>
      <path d="M4.5 22.5a11.5 11.5 0 0 1 23 0" stroke={`url(#g${id})`} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M2.5 22.5h27" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M10 22.5v-5.2M16 22.5v-8.6M22 22.5v-5.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".55" />
    </svg>
  );
}

export function Wordmark({ className = "" }) {
  return (
    <span className={`obsWordmark ${className}`}>
      <BridgeGlyph />
      <span className="obsWordmarkText obsSerif">NAS Bridge</span>
    </span>
  );
}

const pad = value => String(value).padStart(2, "0");

export function StatusCapsule({ online, total, wsState, notes = [] }) {
  const [now, setNow] = useState(() => new Date());
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (notes.length < 2) return undefined;
    const timer = setInterval(() => setIndex(value => value + 1), 5200);
    return () => clearInterval(timer);
  }, [notes.length]);
  const linkUp = wsState === "open";
  const note = notes.length ? notes[index % notes.length] : "";
  return (
    <div className={`obsCapsule${linkUp ? " live" : ""}`} role="status" aria-live="off">
      <span className="obsCapsuleDot" aria-hidden="true" />
      <span className="obsCapsuleNodes"><b>{online}</b><span>/{total}</span> 节点在线</span>
      {note ? <span className="obsCapsuleNote"><ScrambleText text={note} /></span> : null}
      <time className="obsCapsuleClock" dateTime={now.toISOString()}>{pad(now.getHours())}:{pad(now.getMinutes())}</time>
      {!linkUp ? <span className="obsCapsuleWarn">信号{wsState === "connecting" ? "连接中" : "中断"}</span> : null}
    </div>
  );
}

// Side navigation. The lens (a bead of amber light under glass) slides to the
// active item; icons near the pointer swell a little, like a dock. The empty
// slot at the foot is where the jukebox (GlobalMusicPlayer, portaled to
// <body>) parks its record; obsidian.css lines the two up.
export function NavDock({ tabs, active, onSelect, splitAt = -1 }) {
  const listRef = useRef(null);
  const [lens, setLens] = useState(null);
  const measure = () => {
    const list = listRef.current;
    const button = list?.querySelector(`[data-dock="${CSS.escape(active)}"]`);
    if (!button) return;
    setLens({ y: button.offsetTop, h: button.offsetHeight });
  };
  useLayoutEffect(measure, [active, tabs.length]);
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => measure());
    observer.observe(list);
    return () => observer.disconnect();
  });
  const swell = event => {
    if (event.pointerType === "touch") return;
    for (const item of listRef.current.querySelectorAll(".obsDockItem")) {
      const box = item.getBoundingClientRect();
      const distance = Math.abs(event.clientY - (box.top + box.height / 2));
      item.style.setProperty("--mag", (1 + 0.16 * Math.max(0, 1 - distance / 110)).toFixed(3));
    }
  };
  const settle = () => {
    for (const item of listRef.current.querySelectorAll(".obsDockItem")) item.style.setProperty("--mag", "1");
  };
  return (
    <nav className="obsDock" aria-label="工作区">
      <div className="obsDockList" role="tablist" aria-orientation="vertical" ref={listRef} onPointerMove={swell} onPointerLeave={settle}>
        {lens ? <span className="obsDockLens" aria-hidden="true" style={{ transform: `translateY(${lens.y}px)`, height: `${lens.h}px` }} /> : null}
        {tabs.map((tab, index) => (
          <span key={tab.id} className="obsDockSlot">
            {index === splitAt ? <span className="obsDockSplit" aria-hidden="true" /> : null}
            <button
              type="button"
              role="tab"
              aria-selected={active === tab.id}
              data-dock={tab.id}
              className={`obsDockItem${active === tab.id ? " active" : ""}`}
              onClick={() => onSelect(tab.id)}
              data-tip={tab.hint || undefined}
            >
              <span className="obsDockIcon" aria-hidden="true">{tab.icon}</span>
              <span className="obsDockLabel">{tab.label}</span>
              {tab.badge ? <span className="obsDockBadge">{tab.badge}</span> : null}
            </button>
          </span>
        ))}
      </div>
      <span className="obsDockMusicSlot" aria-hidden="true" />
    </nav>
  );
}

export function LegalLine({ className = "" }) {
  return (
    <footer className={`obsLegal ${className}`}>
      <a href="https://beian.miit.gov.cn/" rel="noreferrer" target="_blank">ICP备30177262049410112号</a>
      <a href="https://beian.mps.gov.cn/#/query/webSearch?code=51015602001732" rel="noreferrer" target="_blank">川公网安备51015602001732号</a>
    </footer>
  );
}

// Keyed by module in App, so every switch replays the entrance: the page rises
// out of the glass while a band of prism light crosses it once.
export function ObsidianStage({ children, className = "" }) {
  return (
    <div className={`obsStage ${className}`}>
      {children}
      <span className="obsSweep" aria-hidden="true" />
    </div>
  );
}

const BOOT_KEY = "nas_boot_seen";
function shouldBoot() {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    return sessionStorage.getItem(BOOT_KEY) !== "1";
  } catch {
    return false;
  }
}

// Once per browser session: the wordmark lights up behind a prism line. Any
// click or key skips it.
export function ObsidianBoot() {
  const [phase, setPhase] = useState(() => (shouldBoot() ? "run" : "done"));
  useEffect(() => {
    if (phase !== "run") return undefined;
    try { sessionStorage.setItem(BOOT_KEY, "1"); } catch { /* private storage */ }
    const skip = () => setPhase("leave");
    const timer = setTimeout(skip, 1500);
    window.addEventListener("keydown", skip);
    return () => { clearTimeout(timer); window.removeEventListener("keydown", skip); };
  }, [phase]);
  useEffect(() => {
    if (phase !== "leave") return undefined;
    const timer = setTimeout(() => setPhase("done"), 520);
    return () => clearTimeout(timer);
  }, [phase]);
  if (phase === "done") return null;
  return (
    <div className={`obsBoot${phase === "leave" ? " leave" : ""}`} onClick={() => setPhase("leave")} role="presentation">
      <div className="obsBootCore">
        <BridgeGlyph className="obsBootGlyph" />
        <strong className="obsBootTitle obsSerif">NAS Bridge</strong>
        <span className="obsBootLine" />
        <span className="obsBootNote">正在连接你的私有云</span>
      </div>
    </div>
  );
}
