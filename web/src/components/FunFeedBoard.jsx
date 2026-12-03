import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./FunFeedBoard.css";

const API_BASE = "/fun";
const SETTINGS_KEY = "fc.settings";
const LAYOUT_KEY = "fc.desktopLayout";
const SOURCE_LABEL = {
  telegram: "Telegram",
  bilibili: "B站",
  tieba: "贴吧",
  hotlist: "热榜",
  jandan: "煎蛋",
  hupu: "虎扑",
  douban: "豆瓣",
  lemmy: "Lemmy",
  x: "X",
};

const TAB_META = {
  home: { label: "未读", desc: "看过自动归档，不会在未读重复出现" },
  latest: { label: "全部", desc: "按发布时间倒序浏览所有已收集内容" },
  fav: { label: "收藏", desc: "你点过星标收藏的好笑内容" },
};

const EMPTY_TEXT = {
  latest: "还没有内容",
  fav: "还没有收藏，看到好笑的点收藏",
};

const pad2 = (n) => String(n).padStart(2, "0");
const isHttp = (u) => typeof u === "string" && /^https?:\/\//.test(u);
const isHttps = (u) => typeof u === "string" && /^https:\/\//.test(u);
const mediaUrl = (name) => `${API_BASE}/media/${name}`;

function readSavedSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return { stealth: Boolean(raw?.stealth) };
  } catch {
    return { stealth: false };
  }
}

function readSavedLayout() {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "single" ? "single" : "masonry";
  } catch {
    return "masonry";
  }
}

function relTime(ms) {
  if (!ms) return "";
  const now = Date.now();
  const diff = now - ms;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  const d = new Date(ms);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (ms >= today.getTime()) return `${Math.floor(diff / 3_600_000)}小时前`;
  if (ms >= today.getTime() - 86_400_000) return `昨天 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (diff < 7 * 86_400_000) return `${Math.ceil((today.getTime() - ms) / 86_400_000)}天前`;
  if (d.getFullYear() === today.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function fmtCount(n) {
  if (!Number.isFinite(n)) return "";
  if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, "")}亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, "")}万`;
  return String(n);
}

function fmtDuration(s) {
  if (!Number.isFinite(s)) return "";
  const sec = Math.round(s);
  return `${Math.floor(sec / 60)}:${pad2(sec % 60)}`;
}

function hashHue(str) {
  let h = 0;
  for (const ch of String(str || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}

function initialChar(name) {
  return (Array.from(String(name || "").replace(/^[\s@#·【\[(（]+/, ""))[0] || "?").toUpperCase();
}

async function funApi(path, { method = "GET", body, timeoutMs = 15000 } = {}) {
  const signal = typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
  const res = await fetch(`${API_BASE}/${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

function estimateCardWeight(item) {
  let weight = 120;
  const title = item.title || item.ai?.summary || "";
  const text = (item.text || "").trim();
  weight += Math.min(220, (title.length + (text !== title ? text.length : 0)) * 0.65);
  if (isHttps(item.embed)) {
    weight += 220;
  } else {
    const list = (item.media || []).slice(0, 9);
    if (list.length === 1) {
      const m = list[0];
      if (m.kind === "image" && m.w && m.h) {
        weight += Math.min(420, Math.round(330 * (m.h / m.w)));
      } else {
        weight += 230;
      }
    } else if (list.length > 1) {
      const cols = list.length === 2 || list.length === 4 ? 2 : 3;
      weight += Math.ceil(list.length / cols) * 115;
    }
  }
  if (item.ai?.explain?.trim()) weight += 32;
  if (Array.isArray(item.comments) && item.comments.length) {
    weight += 32 + Math.min(4, item.comments.length) * 34;
  }
  return weight;
}

function CardIcon({ name, filled = false }) {
  if (name === "up") {
    return (
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7 10v12" />
        <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
      </svg>
    );
  }
  if (name === "star") {
    return (
      <svg viewBox="0 0 24 24" width="13" height="13" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    );
  }
  if (name === "detail") {
    return (
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="13" y2="17" />
      </svg>
    );
  }
  if (name === "refresh") {
    return (
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <polyline points="21 3 21 9 15 9" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

/**
 * Integrated FunnyCollector feed board for the NasBridge Command Center homepage.
 * Styled to match the Tactical Terminal design system (dark & light themes).
 */
export default function FunFeedBoard() {
  const [tab, setTab] = useState("home");
  const [layoutMode, setLayoutMode] = useState(readSavedLayout);
  const [stealth, setStealth] = useState(() => readSavedSettings().stealth);
  const [source, setSource] = useState("");
  const [channel, setChannel] = useState("");
  const [items, setItems] = useState([]);
  const [channels, setChannels] = useState([]);
  const [stats, setStats] = useState(null);
  const [unseenTotal, setUnseenTotal] = useState(null);
  const [recentSeen, setRecentSeen] = useState([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [focusedId, setFocusedId] = useState(null);
  const [dismissingIds, setDismissingIds] = useState(() => new Set());
  const [revealedNsfwIds, setRevealedNsfwIds] = useState(() => new Set());
  const [expandedTextIds, setExpandedTextIds] = useState(() => new Set());
  const [expandedTallKeys, setExpandedTallKeys] = useState(() => new Set());
  const [playingEmbedIds, setPlayingEmbedIds] = useState(() => new Set());
  const [peekedKeys, setPeekedKeys] = useState(() => new Set());
  const [brokenKeys, setBrokenKeys] = useState(() => new Set());
  const [detailItemId, setDetailItemId] = useState(null);
  const [recentOpen, setRecentOpen] = useState(false);
  const [lightbox, setLightbox] = useState(null); // { mode: 'image'|'video', list, idx, src, poster, loop, duration }
  const [toastText, setToastText] = useState("");
  const [boardWidth, setBoardWidth] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 1280));

  const boardRef = useRef(null);
  const sentinelRef = useRef(null);
  const cardRefs = useRef(new Map());
  const measuredHeightsRef = useRef(new Map());
  const seenTimersRef = useRef(new Map());
  const pendingSeenRef = useRef(new Set());
  const sessionSeenRef = useRef(new Set());
  const enteredIdsRef = useRef(new Set());
  const flushTimerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const cursorRef = useRef(null);
  const genRef = useRef(0);
  const loadingRef = useRef(false);
  const doneRef = useRef(false);
  // Set when a page fails to load. The automatic loaders (sentinel observer, backfill)
  // then stop, so a feed that keeps failing is not re-requested in a tight loop;
  // the retry button, a tab switch or a dismissed card still load.
  const failedRef = useRef(false);
  const itemsRef = useRef(items);
  const relayoutingRef = useRef(false);
  const modalStackRef = useRef([]);
  const ignorePopRef = useRef(0);
  const lbTouchRef = useRef(null);
  const mediaObserverRef = useRef(null);

  itemsRef.current = items;

  const canHover = typeof window !== "undefined" && window.matchMedia?.("(hover: hover)")?.matches;
  const cols = useMemo(() => {
    if (boardWidth < 760 || layoutMode === "single") return 1;
    return boardWidth >= 1060 ? 3 : 2;
  }, [boardWidth, layoutMode]);

  const showToast = useCallback((text) => {
    setToastText(text);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastText(""), 2100);
  }, []);

  // Measure board container width for responsive 1 / 2 / 3 column layout
  useLayoutEffect(() => {
    const el = boardRef.current;
    if (!el) return undefined;
    const syncWidth = () => {
      const w = Math.round(el.getBoundingClientRect().width || el.clientWidth || 0);
      if (w > 0) setBoardWidth(w);
    };
    syncWidth();
    const raf = requestAnimationFrame(syncWidth);
    window.addEventListener("resize", syncWidth);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncWidth) : null;
    ro?.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", syncWidth);
      ro?.disconnect();
    };
  }, []);

  const flushSeen = useCallback(async (timeoutMs = 5000) => {
    clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
    if (!pendingSeenRef.current.size) return;
    const ids = [...pendingSeenRef.current];
    pendingSeenRef.current.clear();
    try {
      await funApi("api/seen", { method: "POST", body: { ids }, timeoutMs });
    } catch {
      for (const id of ids) pendingSeenRef.current.add(id);
    }
  }, []);

  const beaconSeen = useCallback(() => {
    if (!pendingSeenRef.current.size || typeof navigator?.sendBeacon !== "function") return;
    const blob = new Blob([JSON.stringify({ ids: [...pendingSeenRef.current] })], { type: "application/json" });
    if (navigator.sendBeacon(`${API_BASE}/api/seen`, blob)) {
      pendingSeenRef.current.clear();
    }
  }, []);

  const recordRecent = useCallback((item) => {
    setRecentSeen((prev) => [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 40));
  }, []);

  const markSeen = useCallback(
    (item, urgent = false) => {
      if (!item) return;
      sessionSeenRef.current.add(item.id);
      recordRecent(item);
      if (item.seen) return;
      item.seen = true;
      pendingSeenRef.current.add(item.id);
      setChannels((prev) =>
        prev.map((c) =>
          c.source === item.source && c.channel === item.channel && c.unseen > 0 ? { ...c, unseen: c.unseen - 1 } : c,
        ),
      );
      setUnseenTotal((prev) => (typeof prev === "number" && prev > 0 ? prev - 1 : prev));
      if (urgent) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = setTimeout(() => {
          flushTimerRef.current = null;
          flushSeen();
        }, 350);
      }
    },
    [flushSeen, recordRecent],
  );

  // Scoped Android hardware Back support only when FunFeedBoard overlays are open
  const pushOverlay = useCallback((kind) => {
    if (modalStackRef.current[modalStackRef.current.length - 1] === kind) return;
    modalStackRef.current.push(kind);
    try {
      window.history.pushState({ fcModal: kind }, "");
    } catch {
      // ignore history errors
    }
  }, []);

  const popOverlay = useCallback((kind) => {
    const stack = modalStackRef.current;
    const idx = stack.lastIndexOf(kind);
    if (idx === -1) return;
    if (idx === stack.length - 1) {
      stack.pop();
      ignorePopRef.current += 1;
      try {
        window.history.back();
      } catch {
        ignorePopRef.current = Math.max(0, ignorePopRef.current - 1);
      }
    } else {
      stack.splice(idx, 1);
    }
  }, []);

  const closeLightbox = useCallback(
    ({ fromPop = false } = {}) => {
      setLightbox(null);
      if (fromPop) {
        const idx = modalStackRef.current.lastIndexOf("lightbox");
        if (idx !== -1) modalStackRef.current.splice(idx, 1);
      } else {
        popOverlay("lightbox");
      }
    },
    [popOverlay],
  );

  const closeDetail = useCallback(
    ({ fromPop = false } = {}) => {
      setDetailItemId(null);
      if (fromPop) {
        const idx = modalStackRef.current.lastIndexOf("detail");
        if (idx !== -1) modalStackRef.current.splice(idx, 1);
      } else {
        popOverlay("detail");
      }
    },
    [popOverlay],
  );

  const closeRecent = useCallback(
    ({ fromPop = false } = {}) => {
      setRecentOpen(false);
      if (fromPop) {
        const idx = modalStackRef.current.lastIndexOf("recent");
        if (idx !== -1) modalStackRef.current.splice(idx, 1);
      } else {
        popOverlay("recent");
      }
    },
    [popOverlay],
  );

  useEffect(() => {
    const onPopState = () => {
      if (ignorePopRef.current > 0) {
        ignorePopRef.current -= 1;
        return;
      }
      if (!modalStackRef.current.length) return;
      const top = modalStackRef.current[modalStackRef.current.length - 1];
      if (top === "lightbox") closeLightbox({ fromPop: true });
      else if (top === "detail") closeDetail({ fromPop: true });
      else if (top === "recent") closeRecent({ fromPop: true });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [closeDetail, closeLightbox, closeRecent]);

  const loadChannelsAndStats = useCallback(async () => {
    try {
      const [chData, stData] = await Promise.all([funApi("api/channels"), funApi("api/stats")]);
      if (Array.isArray(chData)) {
        setChannels(chData);
        setUnseenTotal(chData.reduce((sum, c) => sum + (c.unseen || 0), 0));
      }
      if (stData) {
        setStats(stData);
        if (typeof stData.unseen === "number") setUnseenTotal(stData.unseen);
      }
    } catch {
      // non-fatal background telemetry error
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingRef.current || doneRef.current) return;
    loadingRef.current = true;
    failedRef.current = false;
    setLoading(true);
    setErrorMsg("");
    const gen = genRef.current;
    const isHome = tab === "home";
    try {
      const apiTab = isHome ? "best" : tab;
      const limit = isHome && itemsRef.current.length === 0 ? "12" : "15";
      const params = new URLSearchParams({ tab: apiTab, limit });
      if (!isHome) {
        if (source) params.set("source", source);
        if (channel) params.set("channel", channel);
      }
      if (cursorRef.current) params.set("cursor", cursorRef.current);

      const data = await funApi(`api/feed?${params}`);
      if (gen !== genRef.current) return;

      const existingIds = new Set(itemsRef.current.map((x) => x.id));
      const fresh = [];
      for (const item of data.items || []) {
        if (existingIds.has(item.id)) continue;
        if (isHome && (item.seen || sessionSeenRef.current.has(item.id))) continue;
        existingIds.add(item.id);
        fresh.push({
          ...item,
          feedback: item.feedback || { up: false, down: false, fav: false },
        });
      }

      if (fresh.length) {
        setItems((prev) => [...prev, ...fresh]);
      }

      cursorRef.current = data.nextCursor || null;
      const reachedEnd = !data.nextCursor;
      doneRef.current = reachedEnd;
      setDone(reachedEnd);

      if (!fresh.length && !reachedEnd) {
        loadingRef.current = false;
        setLoading(false);
        return loadMore();
      }
    } catch (err) {
      if (gen === genRef.current) {
        failedRef.current = true;
        setErrorMsg(err?.message || "加载失败");
      }
    } finally {
      if (gen === genRef.current) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [channel, source, tab]);

  const resetAndLoad = useCallback(
    async ({ flushFirst = false } = {}) => {
      const gen = ++genRef.current;
      cursorRef.current = null;
      doneRef.current = false;
      loadingRef.current = false;
      for (const t of seenTimersRef.current.values()) clearTimeout(t);
      seenTimersRef.current.clear();
      enteredIdsRef.current.clear();
      setItems([]);
      setDone(false);
      setLoading(false);
      setErrorMsg("");
      setFocusedId(null);
      setPlayingEmbedIds(new Set());

      if (flushFirst && pendingSeenRef.current.size) {
        setLoading(true);
        await flushSeen(3500);
        if (gen !== genRef.current) return;
        setLoading(false);
      }
      loadMore();
    },
    [flushSeen, loadMore],
  );

  // Initial load + tab/filter changes
  useEffect(() => {
    resetAndLoad();
  }, [tab, source, channel, resetAndLoad]);

  useEffect(() => {
    const timer = setTimeout(() => loadChannelsAndStats(), 400);
    return () => clearTimeout(timer);
  }, [loadChannelsAndStats]);

  // Flush seen periodically & on leave
  useEffect(() => {
    const iv = setInterval(() => flushSeen(), 2500);
    const onHide = () => {
      if (document.visibilityState === "hidden") beaconSeen();
    };
    window.addEventListener("pagehide", beaconSeen);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(iv);
      clearTimeout(flushTimerRef.current);
      clearTimeout(toastTimerRef.current);
      for (const t of seenTimersRef.current.values()) clearTimeout(t);
      seenTimersRef.current.clear();
      window.removeEventListener("pagehide", beaconSeen);
      document.removeEventListener("visibilitychange", onHide);
      beaconSeen();
    };
  }, [beaconSeen, flushSeen]);

  // Infinite scroll sentinel
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !loadingRef.current && !doneRef.current && !failedRef.current) {
          loadMore();
        }
      },
      { rootMargin: "0px 0px 800px 0px" },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [loadMore]);

  // Backfill automatically when switching 1-col -> 3-col brings sentinel into viewport
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || loading || done || failedRef.current) return;
    if (el.getBoundingClientRect().top < window.innerHeight + 800) {
      loadMore();
    }
  }, [cols, items.length, loading, done, loadMore]);

  // Seen observer + check sentinel after layout/items changes
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const isUnseenFeed = tab === "home";
    const dwellMs = isUnseenFeed ? 900 : 1200;
    const io = new IntersectionObserver(
      (entries) => {
        if (relayoutingRef.current) return;
        for (const e of entries) {
          const id = e.target.getAttribute("data-fc-id");
          const item = itemsRef.current.find((x) => x.id === id);
          if (!item || item.seen) continue;
          const vh = e.rootBounds?.height ?? window.innerHeight;
          const visible = e.isIntersecting && (e.intersectionRatio >= 0.45 || e.intersectionRect.height >= vh * 0.45);
          if (visible) {
            enteredIdsRef.current.add(id);
            if (!seenTimersRef.current.has(id)) {
              seenTimersRef.current.set(
                id,
                setTimeout(() => {
                  seenTimersRef.current.delete(id);
                  if (document.visibilityState === "visible") markSeen(item, isUnseenFeed);
                }, dwellMs),
              );
            }
          } else {
            if (seenTimersRef.current.has(id)) {
              clearTimeout(seenTimersRef.current.get(id));
              seenTimersRef.current.delete(id);
            }
            if (isUnseenFeed && !e.isIntersecting && enteredIdsRef.current.has(id) && e.boundingClientRect.bottom < 100) {
              markSeen(item, true);
            }
          }
        }
      },
      { threshold: [0, 0.25, 0.45, 0.75] },
    );
    for (const el of cardRefs.current.values()) {
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [items, cols, tab, markSeen]);

  // GIF animation IntersectionObserver
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const modalBusy = Boolean(detailItemId || lightbox);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const v = e.target;
          v.dataset.visible = e.isIntersecting ? "1" : "";
          if (!e.isIntersecting || modalBusy) {
            v.pause();
          } else if (v.dataset.src) {
            if (!v.getAttribute("src")) v.setAttribute("src", v.dataset.src);
            v.muted = true;
            v.play().catch(() => {});
          }
        }
      },
      { threshold: 0.5 },
    );
    mediaObserverRef.current = io;
    const root = boardRef.current;
    if (root) {
      for (const v of root.querySelectorAll("video[data-fc-auto='1']")) {
        io.observe(v);
      }
    }
    return () => {
      io.disconnect();
      mediaObserverRef.current = null;
    };
  }, [items, cols, detailItemId, lightbox]);

  // Pause inline videos when modal overlays open
  useEffect(() => {
    const root = boardRef.current;
    if (!root) return;
    if (detailItemId || lightbox) {
      for (const v of root.querySelectorAll("video")) v.pause();
    } else {
      for (const v of root.querySelectorAll("video[data-fc-auto='1']")) {
        if (v.dataset.visible === "1") {
          v.muted = true;
          v.play().catch(() => {});
        }
      }
    }
  }, [detailItemId, lightbox]);

  const toggleLayout = useCallback(
    (nextMode) => {
      const normalized = nextMode === "single" ? "single" : "masonry";
      for (const [id, el] of cardRefs.current.entries()) {
        if (el?.offsetHeight) measuredHeightsRef.current.set(id, el.offsetHeight);
      }
      relayoutingRef.current = true;
      const changed = normalized !== layoutMode;
      setLayoutMode(normalized);
      try {
        localStorage.setItem(LAYOUT_KEY, normalized);
      } catch {
        // ignore storage errors
      }
      if (changed) {
        showToast(normalized === "single" ? "已切换为单列阅读" : "已切换为瀑布流");
      }
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          relayoutingRef.current = false;
        });
      });
    },
    [layoutMode, showToast],
  );

  const toggleStealth = useCallback(() => {
    setStealth((prev) => {
      const next = !prev;
      try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...saved, stealth: next }));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleRefreshBatch = useCallback(() => {
    setRefreshing(true);
    if (tab === "home") {
      for (const item of itemsRef.current) {
        if (enteredIdsRef.current.has(item.id)) markSeen(item, true);
      }
    }
    boardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    resetAndLoad({ flushFirst: true });
    loadChannelsAndStats();
    setTimeout(() => setRefreshing(false), 480);
  }, [loadChannelsAndStats, markSeen, resetAndLoad, tab]);

  const handleTabSwitch = useCallback(
    (nextTab) => {
      if (tab === nextTab) {
        handleRefreshBatch();
        return;
      }
      setTab(nextTab);
      if (nextTab !== "home") loadChannelsAndStats();
    },
    [handleRefreshBatch, loadChannelsAndStats, tab],
  );

  const sendFeedback = useCallback(
    async (item, action) => {
      markSeen(item, true);
      const prevFeedback = { ...(item.feedback || { up: false, down: false, fav: false }) };
      const nextFeedback = { ...prevFeedback };
      if (action === "up") Object.assign(nextFeedback, { up: true, down: false });
      else if (action === "down") Object.assign(nextFeedback, { up: false, down: true });
      else if (action === "clear") Object.assign(nextFeedback, { up: false, down: false });
      else if (action === "fav") nextFeedback.fav = true;
      else if (action === "unfav") nextFeedback.fav = false;

      const patch = (list) => list.map((x) => (x.id === item.id ? { ...x, feedback: nextFeedback } : x));
      setItems(patch);
      setRecentSeen(patch);
      try {
        await funApi("api/feedback", { method: "POST", body: { id: item.id, action } });
      } catch (err) {
        const rollback = (list) => list.map((x) => (x.id === item.id ? { ...x, feedback: prevFeedback } : x));
        setItems(rollback);
        setRecentSeen(rollback);
        showToast(`操作失败：${err?.message || "请重试"}`);
      }
    },
    [markSeen, showToast],
  );

  const dismissCard = useCallback(
    (item) => {
      if (tab === "home") {
        sendFeedback(item, "down");
        setDismissingIds((prev) => new Set(prev).add(item.id));
        showToast("已跳过 · 将减少此类内容");
        setTimeout(() => {
          setItems((prev) => prev.filter((x) => x.id !== item.id));
          setDismissingIds((prev) => {
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
          if (itemsRef.current.length <= 1 && !doneRef.current && !loadingRef.current) {
            loadMore();
          }
        }, 180);
      } else {
        sendFeedback(item, item.feedback?.down ? "clear" : "down");
      }
    },
    [loadMore, sendFeedback, showToast, tab],
  );

  const openImageLightbox = useCallback(
    (item, idx = 0) => {
      markSeen(item, true);
      const list = (item.media || [])
        .filter((m) => m.kind === "image" && (m.file || m.thumb))
        .map((m) => mediaUrl(m.file || m.thumb));
      if (!list.length) return;
      setLightbox({ mode: "image", list, idx: Math.max(0, idx) });
      pushOverlay("lightbox");
    },
    [markSeen, pushOverlay],
  );

  const openVideoLightbox = useCallback(
    (item, m, thumb) => {
      markSeen(item, true);
      setLightbox({
        mode: "video",
        list: [],
        idx: 0,
        src: mediaUrl(m.file),
        poster: thumb || "",
        loop: m.kind === "animation",
        muted: stealth || m.kind === "animation",
        duration: m.duration,
      });
      pushOverlay("lightbox");
    },
    [markSeen, pushOverlay, stealth],
  );

  const openDetail = useCallback(
    (item) => {
      markSeen(item, true);
      setDetailItemId(item.id);
      pushOverlay("detail");
    },
    [markSeen, pushOverlay],
  );

  const openRecent = useCallback(() => {
    setRecentOpen(true);
    pushOverlay("recent");
  }, [pushOverlay]);

  // Keyboard shortcuts (Escape / lightbox arrows / card navigation only when focus isn't inside an input)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (lightbox) {
        if (e.key === "Escape") {
          e.preventDefault();
          closeLightbox();
        } else if (e.key === "ArrowLeft" && lightbox.mode === "image") {
          setLightbox((prev) => (prev && prev.idx > 0 ? { ...prev, idx: prev.idx - 1 } : prev));
        } else if (e.key === "ArrowRight" && lightbox.mode === "image") {
          setLightbox((prev) => (prev && prev.idx < prev.list.length - 1 ? { ...prev, idx: prev.idx + 1 } : prev));
        }
        return;
      }
      if (detailItemId) {
        if (e.key === "Escape") {
          e.preventDefault();
          closeDetail();
        }
        return;
      }
      if (recentOpen && e.key === "Escape") {
        e.preventDefault();
        closeRecent();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeDetail, closeLightbox, closeRecent, detailItemId, lightbox, recentOpen]);

  // Distribute items across shortest columns when cols > 1
  const columns = useMemo(() => {
    if (cols <= 1) return [items];
    const colItems = Array.from({ length: cols }, () => []);
    const heights = Array.from({ length: cols }, () => 0);
    for (const item of items) {
      let best = 0;
      for (let i = 1; i < cols; i++) {
        if (heights[i] < heights[best]) best = i;
      }
      colItems[best].push(item);
      const h = measuredHeightsRef.current.get(item.id) || estimateCardWeight(item);
      heights[best] += h + 14;
    }
    return colItems;
  }, [cols, items]);

  const detailItem = useMemo(
    () => items.find((x) => x.id === detailItemId) || recentSeen.find((x) => x.id === detailItemId) || null,
    [detailItemId, items, recentSeen],
  );

  const stealthGate = (key) => {
    if (!stealth || canHover || peekedKeys.has(key)) return false;
    setPeekedKeys((prev) => new Set(prev).add(key));
    return true;
  };

  function renderMetaStrip(item) {
    const ai = item.ai || {};
    const m = item.metrics || {};
    const hasReactions = Array.isArray(item.reactions) && item.reactions.length > 0;
    const tags = (ai.tags || []).slice(0, 4);
    const hasAny =
      hasReactions ||
      Number.isFinite(m.rank) ||
      (!hasReactions && (m.views || m.likes || m.comments)) ||
      ai.category ||
      tags.length > 0;
    if (!hasAny) return null;

    return (
      <div className="tacFunMetaStrip">
        {(item.reactions || []).map((r, idx) => (
          <span key={idx} className="tacFunMetricPill">
            {r.emoji} {fmtCount(r.count)}
          </span>
        ))}
        {Number.isFinite(m.rank) && <span className="tacFunMetricPill rank">热榜 #{m.rank}</span>}
        {!hasReactions && m.views > 0 && <span className="tacFunMetricPill">▶ {fmtCount(m.views)}</span>}
        {!hasReactions && m.likes > 0 && <span className="tacFunMetricPill">赞 {fmtCount(m.likes)}</span>}
        {!hasReactions && m.comments > 0 && <span className="tacFunMetricPill">评 {fmtCount(m.comments)}</span>}
        {ai.category && <span className="tacFunCat">{ai.category}</span>}
        {tags.map((t) => (
          <span key={t} className="tacFunTagChip">
            #{t}
          </span>
        ))}
      </div>
    );
  }

  function renderEmbed(item) {
    const cover = (item.media || []).find((m) => m.thumb || m.file);
    const coverSrc = cover ? mediaUrl(cover.thumb || cover.file) : null;
    const playing = playingEmbedIds.has(item.id);
    const tileKey = `${item.id}:embed`;
    return (
      <div
        className={`tacFunTile tacFunEmbed${peekedKeys.has(tileKey) ? " peek" : ""}`}
        onClick={(e) => {
          if (playing) return;
          e.stopPropagation();
          if (stealthGate(tileKey)) return;
          markSeen(item, true);
          setPeekedKeys((prev) => new Set(prev).add(tileKey));
          setPlayingEmbedIds((prev) => new Set(prev).add(item.id));
        }}
      >
        {playing ? (
          <iframe
            src={item.embed}
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            scrolling="no"
            frameBorder="0"
            title={item.title || "视频"}
          />
        ) : (
          <>
            {coverSrc ? <img src={coverSrc} loading="lazy" decoding="async" alt="" /> : <div className="tacFunTilePh">视频</div>}
            <span className="tacFunPlay big">▶</span>
            <span className="tacFunBadge">点击播放</span>
            {cover?.duration && <span className="tacFunBadge dur">{fmtDuration(cover.duration)}</span>}
          </>
        )}
      </div>
    );
  }

  function renderMedia(item) {
    if (isHttps(item.embed)) return renderEmbed(item);
    const list = (item.media || []).slice(0, 9);
    if (!list.length) return null;
    const n = list.length;
    const gridCols = n === 1 ? 1 : n === 2 || n === 4 ? 2 : 3;
    const images = list.filter((m) => m.kind === "image" && (m.file || m.thumb));

    return (
      <div className={`tacFunMediaGrid g${gridCols}`}>
        {list.map((m, idx) => {
          const thumb = m.thumb ? mediaUrl(m.thumb) : m.kind === "image" && m.file ? mediaUrl(m.file) : null;
          const tileKey = `${item.id}:${idx}`;
          const single = n === 1;
          const isTall = single && m.kind === "image" && m.w && m.h && m.w / m.h < 0.62;
          const expandedTall = expandedTallKeys.has(tileKey);
          const peeked = peekedKeys.has(tileKey);
          const broken = brokenKeys.has(tileKey);
          const style = {};
          if (single && thumb && m.kind !== "image") {
            const ar = m.w && m.h ? m.w / m.h : 16 / 9;
            style.aspectRatio = String(Math.min(2.1, Math.max(0.7, ar)));
          }

          if (m.kind === "animation" && m.file) {
            return (
              <div
                key={tileKey}
                className={`tacFunTile kind-animation${single ? " single" : ""}${peeked ? " peek" : ""}`}
                style={style}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!stealthGate(tileKey)) openVideoLightbox(item, m, thumb);
                }}
              >
                <video
                  muted
                  loop
                  playsInline
                  preload="none"
                  poster={thumb || undefined}
                  data-src={mediaUrl(m.file)}
                  data-fc-auto="1"
                  ref={(v) => {
                    if (v && mediaObserverRef.current) mediaObserverRef.current.observe(v);
                  }}
                />
                <span className="tacFunBadge">GIF</span>
              </div>
            );
          }

          return (
            <div
              key={tileKey}
              className={`tacFunTile kind-${m.kind}${single ? " single" : ""}${!thumb ? " remote" : ""}${isTall ? " isTall" : ""}${expandedTall ? " expanded" : ""}${peeked ? " peek" : ""}`}
              style={style}
              onClick={(e) => {
                e.stopPropagation();
                if (stealthGate(tileKey)) return;
                if (m.kind === "image") {
                  if (!m.file && !m.thumb) {
                    if (isHttp(m.remoteUrl)) window.open(m.remoteUrl, "_blank", "noopener");
                  } else {
                    openImageLightbox(item, images.indexOf(m));
                  }
                } else if (!m.file) {
                  const href = isHttp(m.remoteUrl) ? m.remoteUrl : item.url;
                  if (isHttp(href)) window.open(href, "_blank", "noopener");
                } else {
                  openVideoLightbox(item, m, thumb);
                }
              }}
            >
              {thumb && !broken ? (
                <img
                  src={thumb}
                  loading="lazy"
                  decoding="async"
                  alt=""
                  draggable={false}
                  width={m.w || undefined}
                  height={m.h || undefined}
                  onError={() => setBrokenKeys((prev) => new Set(prev).add(tileKey))}
                />
              ) : (
                <div className="tacFunTilePh">{broken ? "加载失败" : m.kind === "image" ? "图片" : "视频"}</div>
              )}

              {isTall && !expandedTall && (
                <button
                  type="button"
                  className="tacFunTallExpandBtn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (stealthGate(tileKey)) return;
                    setExpandedTallKeys((prev) => new Set(prev).add(tileKey));
                    setPeekedKeys((prev) => new Set(prev).add(tileKey));
                    markSeen(item, true);
                  }}
                >
                  展开长图
                </button>
              )}

              {m.kind === "image" && !m.file && !m.thumb && <span className="tacFunBadge">外链</span>}
              {m.kind !== "image" && (
                <>
                  <span className="tacFunPlay">▶</span>
                  {m.duration && <span className="tacFunBadge dur">{fmtDuration(m.duration)}</span>}
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  function renderActionStrip(item, withDetail = true) {
    const f = item.feedback || { up: false, down: false, fav: false };
    return (
      <div className="tacFunActions">
        <button
          type="button"
          className={`tacFunAct${f.up ? " upOn" : ""}`}
          aria-pressed={f.up}
          onClick={(e) => {
            e.stopPropagation();
            sendFeedback(item, f.up ? "clear" : "up");
          }}
        >
          <CardIcon name="up" />
          <span>好笑</span>
        </button>
        <button
          type="button"
          className={`tacFunAct${f.fav ? " favOn" : ""}`}
          aria-pressed={f.fav}
          onClick={(e) => {
            e.stopPropagation();
            sendFeedback(item, f.fav ? "unfav" : "fav");
          }}
        >
          <CardIcon name="star" filled={f.fav} />
          <span>{f.fav ? "已藏" : "收藏"}</span>
        </button>
        {withDetail && (
          <button
            type="button"
            className="tacFunAct"
            onClick={(e) => {
              e.stopPropagation();
              openDetail(item);
            }}
          >
            <CardIcon name="detail" />
            <span>详情</span>
          </button>
        )}
        <a
          className="tacFunAct"
          href={isHttp(item.url) ? item.url : "#"}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            e.stopPropagation();
            markSeen(item, true);
          }}
        >
          <CardIcon name="external" />
          <span>原帖</span>
        </a>
      </div>
    );
  }

  function renderCard(item) {
    const ai = item.ai || {};
    const score = Math.min(10, Math.max(0, Math.round(ai.funny ?? 0)));
    const scoreTier = score >= 9 ? "high" : score >= 5 ? "mid" : "";
    const metaBits = [item.author, relTime(item.publishedAt), SOURCE_LABEL[item.source] || item.source].filter(Boolean);
    const title = item.title || ai.summary;
    const text = (item.text || "").trim();
    const isLong = text.length > 200 || text.split("\n").length > 6;
    const isTextExpanded = expandedTextIds.has(item.id);
    const nsfw = ((ai.nsfw ?? 0) >= 1 || item.sensitive === true) && !revealedNsfwIds.has(item.id);
    const maxComments = cols > 1 ? 4 : 6;
    const comments = Array.isArray(item.comments) ? item.comments : [];

    return (
      <article
        key={item.id}
        data-fc-id={item.id}
        ref={(el) => {
          if (el) cardRefs.current.set(item.id, el);
          else cardRefs.current.delete(item.id);
        }}
        className={`tacFunCard${focusedId === item.id ? " isFocused" : ""}${dismissingIds.has(item.id) ? " dismissing" : ""}`}
        onClick={() => setFocusedId(item.id)}
        onDoubleClick={(e) => {
          if (e.target instanceof Element && e.target.closest("button, a, .tacFunTile, summary, details")) return;
          const nextAction = item.feedback?.up ? "clear" : "up";
          sendFeedback(item, nextAction);
          showToast(nextAction === "up" ? "已标为好笑" : "已取消好笑");
        }}
      >
        <header className="tacFunCardHead">
          <div className="tacFunCardHeadLeft">
            <div
              className="tacFunAvatar"
              style={{ background: `hsl(${hashHue(item.channel)} 38% 28%)` }}
              aria-hidden="true"
            >
              {initialChar(item.channel)}
            </div>
            <div className="tacFunCardMetaWrap">
              <span className="tacFunChannel">{item.channel}</span>
              <span className="tacFunMeta">{metaBits.join(" · ")}</span>
            </div>
          </div>
          <div className="tacFunCardHeadRight">
            <span className={`tacFunScore ${scoreTier}`}>乐子 {ai.funny ?? "?"}</span>
            <button
              type="button"
              className={`tacFunDismiss${item.feedback?.down ? " active" : ""}`}
              title={tab === "home" ? "跳过/不好笑" : "不好笑"}
              aria-label="跳过/不好笑"
              onClick={(e) => {
                e.stopPropagation();
                dismissCard(item);
              }}
            >
              ✕
            </button>
          </div>
        </header>

        <div className="tacFunContentWrap">
          <div className={`tacFunContent${nsfw ? " blurred" : ""}`}>
            {title && <div className="tacFunTitle">{title}</div>}
            {text && text !== title && (
              <>
                <div className={`tacFunText${isLong && !isTextExpanded ? " clamp" : ""}`}>{text}</div>
                {isLong && (
                  <button
                    type="button"
                    className="tacFunLinkBtn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedTextIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                    }}
                  >
                    {isTextExpanded ? "收起" : "展开"}
                  </button>
                )}
              </>
            )}
            {renderMedia(item)}
          </div>
          {nsfw && (
            <button
              type="button"
              className="tacFunSensCover"
              onClick={(e) => {
                e.stopPropagation();
                setRevealedNsfwIds((prev) => new Set(prev).add(item.id));
              }}
            >
              <b>可能不适宜内容</b>
              <span>点一下查看</span>
            </button>
          )}
        </div>

        {renderMetaStrip(item)}

        {ai.explain && ai.explain.trim() && (
          <details className="tacFunExplain" onClick={(e) => e.stopPropagation()}>
            <summary>梗解释</summary>
            <div className="tacFunExplainBody">{ai.explain}</div>
          </details>
        )}

        {comments.length > 0 && (
          <div className="tacFunComments">
            <div className="tacFunCommentsHead">
              <span>热评 · {comments.length}</span>
              {comments.length > maxComments && (
                <button
                  type="button"
                  className="tacFunLinkBtn"
                  onClick={(e) => {
                    e.stopPropagation();
                    openDetail(item);
                  }}
                >
                  全部 {comments.length} 条
                </button>
              )}
            </div>
            {comments.slice(0, maxComments).map((c, idx) => (
              <div key={idx} className="tacFunComment">
                {c.author && <span className="tacFunCommentAuthor">{c.author}：</span>}
                <span className="tacFunCommentText">{c.text}</span>
                {c.likes > 0 && <span className="tacFunCommentLikes"> · {fmtCount(c.likes)}赞</span>}
              </div>
            ))}
          </div>
        )}

        {renderActionStrip(item, true)}
      </article>
    );
  }

  function renderDetailMedia(item) {
    if (isHttps(item.embed)) return [renderEmbed(item)];
    const images = (item.media || []).filter((m) => m.kind === "image" && (m.file || m.thumb));
    return (item.media || []).map((m, idx) => {
      const thumb = m.thumb ? mediaUrl(m.thumb) : m.kind === "image" && m.file ? mediaUrl(m.file) : null;
      if (m.kind === "image" && thumb) {
        return (
          <img
            key={idx}
            src={thumb}
            alt=""
            style={{ cursor: "zoom-in" }}
            onClick={() => openImageLightbox(item, images.indexOf(m))}
          />
        );
      }
      if ((m.kind === "video" || m.kind === "animation") && m.file) {
        return (
          <video
            key={idx}
            src={mediaUrl(m.file)}
            poster={thumb || undefined}
            controls
            loop={m.kind === "animation"}
            muted={stealth || m.kind === "animation"}
            playsInline
          />
        );
      }
      return null;
    }).filter(Boolean);
  }

  const unseenBadgeText = typeof unseenTotal === "number" && unseenTotal > 0 ? (unseenTotal > 99 ? "99+" : String(unseenTotal)) : "";
  const isHomeEmpty = done && tab === "home" && items.length === 0 && !errorMsg;
  const tabMeta = TAB_META[tab] || TAB_META.home;

  return (
    <section
      id="tac-fun-board"
      ref={boardRef}
      className={`tacFunBoard${stealth ? " stealth" : ""}`}
      aria-label="乐子收集器"
    >
      <header className="tacFunHeader">
        <div className="tacFunHeaderTop">
          <div className="tacFunBrandBlock">
            <div className="tacFunTitleRow">
              <h3>乐子收集器</h3>
              <span className="tacFunTelemetry">
                <i className="tacFunDot" aria-hidden="true" />
                <span>
                  {typeof unseenTotal === "number" ? `${unseenTotal} 条未读` : "正在统计未读"}
                  {typeof stats?.posts === "number" ? `，共 ${stats.posts} 条` : ""}
                  {stats?.lastIngestAt ? `，${relTime(stats.lastIngestAt)}更新` : ""}
                </span>
              </span>
            </div>
          </div>

          <div className="tacFunControls">
            <button
              type="button"
              className="tacFunKeyBtn"
              onClick={openRecent}
              title="查看本次会话已归档条目"
            >
              <span>刚看过</span>
              {recentSeen.length > 0 && <span className="tacFunKeyCount">{recentSeen.length}</span>}
            </button>

            <button
              type="button"
              className={`tacFunKeyBtn${stealth ? " active" : ""}`}
              aria-pressed={stealth}
              onClick={toggleStealth}
              title="图片和视频先模糊，悬停或轻点才显示"
            >
              <span>摸鱼模糊</span>
            </button>

            <div className="tacFunLayoutKeys" role="group" aria-label="桌面排版">
              <button
                type="button"
                className={`tacFunKeyBtn${layoutMode === "masonry" ? " active" : ""}`}
                aria-pressed={layoutMode === "masonry"}
                onClick={() => toggleLayout("masonry")}
              >
                瀑布流
              </button>
              <button
                type="button"
                className={`tacFunKeyBtn${layoutMode === "single" ? " active" : ""}`}
                aria-pressed={layoutMode === "single"}
                onClick={() => toggleLayout("single")}
              >
                单列
              </button>
            </div>

            <button
              type="button"
              className={`tacFunPrimaryBtn${refreshing ? " spinning" : ""}`}
              onClick={handleRefreshBatch}
            >
              <CardIcon name="refresh" />
              <span>换一批</span>
            </button>

            <a
              className="tacFunKeyBtn"
              href="/fun/"
              target="_blank"
              rel="noopener noreferrer"
              title="在新标签打开独立全屏版"
            >
              独立页 ↗
            </a>
          </div>
        </div>

        <div className="tacFunNavRow">
          <div className="tacFunTabs" role="tablist" aria-label="信息流视图">
            {["home", "latest", "fav"].map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={`tacFunTab${tab === t ? " active" : ""}`}
                onClick={() => handleTabSwitch(t)}
              >
                <span>{TAB_META[t].label}</span>
                {t === "home" && unseenBadgeText && <span className="tacFunTabBadge">{unseenBadgeText}</span>}
              </button>
            ))}
          </div>
          <span className="tacFunTabDesc">{tabMeta.desc}</span>
        </div>

        {tab !== "home" && channels.length > 0 && (
          <div className="tacFunChipsWrap" aria-label="频道筛选">
            <button
              type="button"
              className={`tacFunChip${!source ? " active" : ""}`}
              onClick={() => {
                setSource("");
                setChannel("");
              }}
            >
              <span>全部</span>
              {unseenTotal > 0 && <span className="tacFunChipCount">{unseenTotal > 99 ? "99+" : unseenTotal}</span>}
            </button>
            {channels.map((c) => {
              const active = source === c.source && channel === c.channel;
              return (
                <button
                  key={`${c.source}:${c.channel}`}
                  type="button"
                  className={`tacFunChip${active ? " active" : ""}`}
                  onClick={() => {
                    if (active) {
                      setSource("");
                      setChannel("");
                    } else {
                      setSource(c.source);
                      setChannel(c.channel);
                    }
                  }}
                >
                  <span>{c.channel}</span>
                  {c.unseen > 0 && <span className="tacFunChipCount">{c.unseen > 99 ? "99+" : c.unseen}</span>}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {cols > 1 ? (
        <div
          className={`tacFunGrid isMasonry cols-${cols}`}
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {columns.map((colList, idx) => (
            <div key={idx} className="tacFunCol">
              {colList.map((item) => renderCard(item))}
            </div>
          ))}
        </div>
      ) : (
        <div className="tacFunGrid isSingle cols-1">{items.map((item) => renderCard(item))}</div>
      )}

      {isHomeEmpty ? (
        <div className="tacFunEmptyBox">
          <h4>这一波未读乐子都看完了</h4>
          <p>看过的段子已自动归档；可在「刚看过」找回，或去「全部」继续逛。</p>
          <div className="tacFunEmptyBtns">
            <button type="button" className="tacFunPrimaryBtn" onClick={handleRefreshBatch}>
              刷新看看新段子
            </button>
            <button type="button" className="tacFunKeyBtn" onClick={() => handleTabSwitch("latest")}>
              去「全部」逛逛
            </button>
          </div>
        </div>
      ) : (
        <div className="tacFunStatus">
          {errorMsg ? (
            <button type="button" className="tacFunLinkBtn" onClick={loadMore}>
              加载失败（{errorMsg}），点此重试
            </button>
          ) : loading ? (
            "正在拉取段子…"
          ) : done ? (
            items.length ? "没有更多了" : EMPTY_TEXT[tab]
          ) : (
            ""
          )}
        </div>
      )}

      <div ref={sentinelRef} className="tacFunSentinel" aria-hidden="true" />

      {/* Detail Modal */}
      {detailItem &&
        createPortal(
          <div className="tacFunOverlay detail" role="dialog" aria-modal="true" aria-label="帖子详情" onClick={() => closeDetail()}>
            <div className="tacFunModalCard tacFunDetailCard" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="tacFunModalClose tacFunDetailClose"
                aria-label="关闭"
                onClick={() => closeDetail()}
              >
                ✕
              </button>
              {(() => {
                const ai = detailItem.ai || {};
                const score = Math.min(10, Math.max(0, Math.round(ai.funny ?? 0)));
                const scoreTier = score >= 9 ? "high" : score >= 5 ? "mid" : "";
                const title = detailItem.title || ai.summary;
                const text = (detailItem.text || "").trim();
                const mediaNodes = renderDetailMedia(detailItem);
                const infoContent = (
                  <>
                    <header className="tacFunCardHead">
                      <div className="tacFunCardHeadLeft">
                        <div
                          className="tacFunAvatar"
                          style={{ background: `hsl(${hashHue(detailItem.channel)} 38% 28%)` }}
                          aria-hidden="true"
                        >
                          {initialChar(detailItem.channel)}
                        </div>
                        <div className="tacFunCardMetaWrap">
                          <span className="tacFunChannel">{detailItem.channel}</span>
                          <span className="tacFunMeta">
                            {[detailItem.author, relTime(detailItem.publishedAt), SOURCE_LABEL[detailItem.source] || detailItem.source]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                      </div>
                      <span className={`tacFunScore ${scoreTier}`}>乐子 {ai.funny ?? "?"}</span>
                    </header>

                    {title && <div className="tacFunTitle" style={{ fontSize: "16.5px" }}>{title}</div>}
                    {text && text !== title && <div className="tacFunText">{text}</div>}
                    {renderMetaStrip(detailItem)}

                    {ai.explain && ai.explain.trim() && (
                      <details className="tacFunExplain" open>
                        <summary>梗解释</summary>
                        <div className="tacFunExplainBody">{ai.explain}</div>
                      </details>
                    )}

                    {Array.isArray(detailItem.comments) && detailItem.comments.length > 0 && (
                      <div className="tacFunComments">
                        <div className="tacFunCommentsHead">
                          <span>全部热评 · {detailItem.comments.length}</span>
                        </div>
                        {detailItem.comments.map((c, idx) => (
                          <div key={idx} className="tacFunComment">
                            {c.author && <span className="tacFunCommentAuthor">{c.author}：</span>}
                            <span className="tacFunCommentText">{c.text}</span>
                            {c.likes > 0 && <span className="tacFunCommentLikes"> · {fmtCount(c.likes)}赞</span>}
                          </div>
                        ))}
                      </div>
                    )}

                    {renderActionStrip(detailItem, false)}
                  </>
                );

                return mediaNodes.length > 0 ? (
                  <div className="tacFunDetailSplit">
                    <div className="tacFunDetailMediaPane">{mediaNodes}</div>
                    <div className="tacFunDetailInfoPane">{infoContent}</div>
                  </div>
                ) : (
                  <div className="tacFunDetailSinglePane">{infoContent}</div>
                );
              })()}
            </div>
          </div>,
          document.body,
        )}

      {/* Recent Seen Modal */}
      {recentOpen &&
        createPortal(
          <div className="tacFunOverlay" role="dialog" aria-modal="true" aria-label="刚看过" onClick={() => closeRecent()}>
            <div className="tacFunModalCard tacFunRecentCard" onClick={(e) => e.stopPropagation()}>
              <div className="tacFunModalHead">
                <span>刚看过（本次会话已归档）</span>
                <button type="button" className="tacFunModalClose" aria-label="关闭" onClick={() => closeRecent()}>
                  ✕
                </button>
              </div>
              <div className="tacFunRecentBody">
                {recentSeen.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "24px", color: "var(--text-faint)" }}>
                    这次浏览还没有刚看过的条目
                  </div>
                ) : (
                  recentSeen.map((item) => {
                    const firstImg = (item.media || []).find((m) => m.thumb || (m.kind === "image" && m.file));
                    const thumbUrl = firstImg ? mediaUrl(firstImg.thumb || firstImg.file) : null;
                    const fav = Boolean(item.feedback?.fav);
                    return (
                      <div key={item.id} className="tacFunRecentRow" onClick={() => openDetail(item)}>
                        {thumbUrl && <img className="tacFunRecentThumb" src={thumbUrl} alt="" loading="lazy" />}
                        <div className="tacFunRecentInfo">
                          <div className="tacFunRecentTitle">
                            {item.title || item.ai?.summary || (item.text || "").slice(0, 60) || "无标题"}
                          </div>
                          <div className="tacFunRecentSub">
                            {item.channel} · {relTime(item.publishedAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`tacFunKeyBtn${fav ? " active" : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            sendFeedback(item, fav ? "unfav" : "fav");
                          }}
                        >
                          {fav ? "已收藏" : "收藏"}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Lightbox */}
      {lightbox &&
        createPortal(
          <div
            className="tacFunOverlay lightbox"
            role="dialog"
            aria-modal="true"
            aria-label="媒体查看器"
            onClick={(e) => {
              if (e.target === e.currentTarget || e.target.classList.contains("tacFunLbStage")) {
                closeLightbox();
              }
            }}
            onTouchStart={(e) => {
              if (e.target instanceof Element && e.target.tagName === "VIDEO") return;
              if (e.touches.length === 1) {
                lbTouchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
              }
            }}
            onTouchEnd={(e) => {
              if (!lbTouchRef.current) return;
              const t = e.changedTouches[0];
              const dx = t.clientX - lbTouchRef.current.x;
              const dy = t.clientY - lbTouchRef.current.y;
              lbTouchRef.current = null;
              if (lightbox.mode === "image" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
                setLightbox((prev) => {
                  if (!prev) return prev;
                  const nextIdx = prev.idx + (dx < 0 ? 1 : -1);
                  if (nextIdx < 0 || nextIdx >= prev.list.length) return prev;
                  return { ...prev, idx: nextIdx };
                });
              } else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) {
                closeLightbox();
              }
            }}
          >
            <div className="tacFunLbStage">
              {lightbox.mode === "image" ? (
                <img src={lightbox.list[lightbox.idx]} alt="" />
              ) : (
                <video
                  src={lightbox.src}
                  poster={lightbox.poster || undefined}
                  controls
                  autoPlay
                  loop={lightbox.loop}
                  muted={lightbox.muted}
                  playsInline
                />
              )}
            </div>
            <button type="button" className="tacFunLbBtn close" aria-label="关闭" onClick={() => closeLightbox()}>
              ✕
            </button>
            {lightbox.mode === "image" && lightbox.idx > 0 && (
              <button
                type="button"
                className="tacFunLbBtn prev"
                aria-label="上一张"
                onClick={() => setLightbox((prev) => (prev ? { ...prev, idx: prev.idx - 1 } : prev))}
              >
                ‹
              </button>
            )}
            {lightbox.mode === "image" && lightbox.idx < lightbox.list.length - 1 && (
              <button
                type="button"
                className="tacFunLbBtn next"
                aria-label="下一张"
                onClick={() => setLightbox((prev) => (prev ? { ...prev, idx: prev.idx + 1 } : prev))}
              >
                ›
              </button>
            )}
            <div className="tacFunLbCount">
              {lightbox.mode === "image"
                ? lightbox.list.length > 1
                  ? `${lightbox.idx + 1} / ${lightbox.list.length}`
                  : ""
                : lightbox.duration
                  ? fmtDuration(lightbox.duration)
                  : ""}
            </div>
          </div>,
          document.body,
        )}

      {toastText && createPortal(<div className="tacFunToast">{toastText}</div>, document.body)}
    </section>
  );
}
