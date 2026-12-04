import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { encode } from "uqr";
import { prefersReducedMotion } from "../fx/env";
import { formatAge, formatCount, formatDuration, mergeFeed, qrPath, sizedImage } from "./tvFormat";
import "./TVPage.css";

/*
 * TV: Bilibili's home-page recommendations, in our own page. The storage node asks
 * Bilibili (as the node's one shared account, once an admin has scanned in; the bot's
 * downloads use the same) and hands back the cards and, for a chosen video, where its
 * mp4 is. The browser plays that straight from Bilibili's CDN: no video passes through
 * the server or the node. Bilibili's pictures refuse another site's Referer, so every
 * one of them is asked without (referrerPolicy="no-referrer").
 */

// A node from before this page never answers; it is told apart by waiting this long.
const STATUS_TIMEOUT_MS = 15_000;
const LOGIN_POLL_MS = 2000;
const GHOST_CARDS = 12;

const videoPage = bvid => `https://www.bilibili.com/video/${bvid}`;

export default function TVPage({ p2p, clients = [], user = null, onToast }) {
  const hostId = useMemo(() => clients.find(client => client.status === "online")?.id || "", [clients]);
  const isAdmin = user?.role === "admin";
  // connecting | ready | no-node | old-node | error
  const [phase, setPhase] = useState(hostId ? "connecting" : "no-node");
  const [phaseError, setPhaseError] = useState("");
  const [account, setAccount] = useState(null);
  const [items, setItems] = useState([]);
  const [feed, setFeed] = useState({ loading: false, error: "" });
  const [current, setCurrent] = useState(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [retries, setRetries] = useState(0);
  const pageRef = useRef(0);
  const loadingRef = useRef(false);
  // Replies from a node the page has since left behind are dropped.
  const sessionRef = useRef(0);
  const bodyRef = useRef(null);
  const screenRef = useRef(null);
  const sentinelRef = useRef(null);

  const request = useCallback((action, payload, timeoutMs) => p2p.bilibiliTv(hostId, action, payload, timeoutMs), [p2p, hostId]);

  const loadFeed = useCallback(async ({ fresh = false } = {}) => {
    if (loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    const session = sessionRef.current;
    const page = pageRef.current + 1;
    setFeed({ loading: true, fresh, error: "" });
    try {
      const reply = await request("feed", { page });
      if (session !== sessionRef.current) {
        return;
      }
      pageRef.current = page;
      setItems(shown => mergeFeed(fresh ? [] : shown, reply.items || []));
      setFeed({ loading: false, error: "" });
    } catch (error) {
      if (session === sessionRef.current) {
        setFeed({ loading: false, error: error?.message || "取推荐失败" });
      }
    } finally {
      loadingRef.current = false;
    }
  }, [request]);

  useEffect(() => {
    sessionRef.current += 1;
    const session = sessionRef.current;
    pageRef.current = 0;
    loadingRef.current = false;
    setItems([]);
    setCurrent(null);
    setAccount(null);
    setFeed({ loading: false, error: "" });
    setPhaseError("");
    if (!hostId) {
      setPhase("no-node");
      return undefined;
    }
    setPhase("connecting");
    if (!p2p) {
      return undefined;
    }
    request("status", {}, STATUS_TIMEOUT_MS).then(reply => {
      if (session !== sessionRef.current) {
        return;
      }
      setAccount(reply.account || { loggedIn: false });
      setPhase("ready");
      loadFeed({ fresh: true });
    }, error => {
      if (session !== sessionRef.current) {
        return;
      }
      setPhase(error?.noReply ? "old-node" : "error");
      setPhaseError(error?.message || "连不上存储节点");
    });
    return undefined;
  }, [hostId, p2p, request, loadFeed, retries]);

  // More cards as the end of the feed comes near. Watched again after every page, so a
  // page that leaves the end still in sight asks for the next.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || phase !== "ready" || feed.error || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        loadFeed();
      }
    }, { rootMargin: "0px 0px 600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [phase, items.length, feed.error, loadFeed]);

  // A video just chosen comes into view (on a wide screen it is already there, beside the list).
  useEffect(() => {
    if (current) {
      screenRef.current?.scrollIntoView?.({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [current?.bvid]);

  const refresh = () => {
    loadFeed({ fresh: true });
    // The list scrolls in the page on a wide screen, with the whole page on a phone.
    const top = { top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" };
    bodyRef.current?.scrollTo?.(top);
    bodyRef.current?.closest(".mobilePageContent")?.scrollTo?.(top);
  };

  const signedIn = nextAccount => {
    setLoginOpen(false);
    setAccount(nextAccount || { loggedIn: true });
    onToast?.(`已登录 B站${nextAccount?.name ? `：${nextAccount.name}` : ""}，推荐换成这个账号的`, "success");
    loadFeed({ fresh: true });
  };

  const logout = async () => {
    if (!window.confirm("退出后，TV 和机器人下载都不再用这个 B站 账号。确定退出？")) {
      return;
    }
    try {
      const reply = await request("logout");
      setAccount(reply.account || { loggedIn: false });
      onToast?.("已退出 B站，接下来是游客推荐", "success");
      loadFeed({ fresh: true });
    } catch (error) {
      onToast?.(`退出失败：${error?.message || "存储节点没有回应"}`, "error");
    }
  };

  const index = current ? items.findIndex(item => item.bvid === current.bvid) : -1;
  const next = index >= 0 ? items[index + 1] || null : null;

  return (
    <section className="workspacePage tvWorkspacePage tvPage">
      <header className="moduleHeading tvHeading">
        <div>
          <h2>TV</h2>
          <p>B站首页推荐。视频从 B站 直接播放，不经过服务器和存储节点。</p>
        </div>
        <div className="tvHeadActions">
          <AccountChip account={account} />
          {isAdmin && phase === "ready" && account ? (
            account.loggedIn
              ? <button type="button" className="obsAction" onClick={logout}>退出登录</button>
              : <button type="button" className="obsAction primary" onClick={() => setLoginOpen(true)}>扫码登录</button>
          ) : null}
          <button type="button" className="obsAction" onClick={refresh} disabled={phase !== "ready" || feed.loading}>换一批</button>
        </div>
      </header>

      <div className={`tvBody${current ? " watching" : ""}`} ref={bodyRef}>
        {current ? (
          <Stage key={current.bvid} item={current} next={next} request={request} screenRef={screenRef} onPlay={setCurrent} onClose={() => setCurrent(null)} />
        ) : null}
        <div className="tvFeed">
          {phase === "ready" ? (
            <>
              {items.length ? (
                <ul className={`tvGrid${feed.loading && feed.fresh ? " dim" : ""}`}>
                  {items.map(item => (
                    <li key={item.bvid}>
                      <FeedCard item={item} active={item.bvid === current?.bvid} onPlay={() => setCurrent(item)} />
                    </li>
                  ))}
                </ul>
              ) : feed.loading ? <GhostGrid label="正在取推荐" /> : null}
              <div className="tvMore" ref={sentinelRef}>
                {feed.error ? (
                  <>
                    <span>{feed.error}</span>
                    <button type="button" className="obsAction" onClick={() => loadFeed()}>重试</button>
                  </>
                ) : feed.loading ? (
                  <span>正在取推荐…</span>
                ) : items.length ? (
                  <button type="button" className="obsAction" onClick={() => loadFeed()}>加载更多</button>
                ) : (
                  <>
                    <span>B站 这次没给推荐。</span>
                    <button type="button" className="obsAction" onClick={refresh}>换一批</button>
                  </>
                )}
              </div>
            </>
          ) : phase === "connecting" ? (
            <GhostGrid label="正在连接存储节点" />
          ) : (
            <Notice phase={phase} message={phaseError} onRetry={() => setRetries(count => count + 1)} />
          )}
        </div>
      </div>

      {loginOpen ? createPortal(<LoginDialog request={request} onSignedIn={signedIn} onClose={() => setLoginOpen(false)} />, document.body) : null}
    </section>
  );
}

// Cards standing in until the first page of the feed is here.
function GhostGrid({ label }) {
  return (
    <ul className="tvGrid" aria-label={label}>
      {Array.from({ length: GHOST_CARDS }, (_, ghost) => (
        <li key={ghost} className="tvCard ghost" aria-hidden="true">
          <span className="tvCardCover" />
          <span className="tvGhostLine" />
          <span className="tvGhostLine short" />
        </li>
      ))}
    </ul>
  );
}

function Notice({ phase, message, onRetry }) {
  if (phase === "no-node") {
    return (
      <div className="tvNotice">
        <h3>没有在线的存储节点</h3>
        <p>TV 的推荐由存储节点向 B站 获取。让一台存储节点上线后再来。</p>
      </div>
    );
  }
  if (phase === "old-node") {
    return (
      <div className="tvNotice">
        <h3>存储节点没有回应</h3>
        <p>它可能还是不支持 B站 的旧版本：在节点上 git pull 并重启 storage-client 后再试。也可能只是连接不稳。</p>
        <button type="button" className="obsAction" onClick={onRetry}>重试</button>
      </div>
    );
  }
  return (
    <div className="tvNotice">
      <h3>没能取到推荐</h3>
      <p>{message}</p>
      <button type="button" className="obsAction" onClick={onRetry}>重试</button>
    </div>
  );
}

function AccountChip({ account }) {
  if (!account) {
    return null;
  }
  if (!account.loggedIn) {
    return (
      <span className="tvAccount" title="没有登录 B站：看到的是游客推荐">
        <span className="tvAccountBlank" aria-hidden="true">B</span>
        <span>游客推荐</span>
      </span>
    );
  }
  return (
    <span className="tvAccount" title="B站 共享账号：大家在 TV 里看到的是这个账号的推荐，机器人下载 B站 视频也用它">
      {account.face ? <img src={sizedImage(account.face, 60, 60)} alt="" referrerPolicy="no-referrer" /> : <span className="tvAccountBlank" aria-hidden="true">B</span>}
      <span><b>{account.name || "已登录"}</b>{account.level ? ` · Lv${account.level}` : ""}</span>
    </span>
  );
}

function FeedCard({ item, active, onPlay }) {
  return (
    <button type="button" className={`tvCard${active ? " active" : ""}`} onClick={onPlay} aria-current={active ? "true" : undefined}>
      <span className="tvCardCover">
        <img src={sizedImage(item.cover, 640, 360)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
        {item.duration ? <span className="tvCardTime">{formatDuration(item.duration)}</span> : null}
        {active ? <span className="tvCardNow">正在播放</span> : null}
      </span>
      <span className="tvCardText">
        <span className="tvCardTitle">{item.title}</span>
        <span className="tvCardMeta">
          {item.reason ? <span className="tvCardReason">{item.reason}</span> : null}
          {item.author} · {formatCount(item.views)}播放
        </span>
      </span>
    </button>
  );
}

// The chosen video: its mp4 straight from Bilibili. When an address will not play, the
// next one is tried (other hosts, then Bilibili's mirrors); when they have all run out
// (they last two hours), the node is asked for fresh ones and the video picks up where it was.
function Stage({ item, next, request, screenRef, onPlay, onClose }) {
  const [play, setPlay] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const videoRef = useRef(null);
  const resumeAt = useRef(0);
  const resolvedAt = useRef(0);
  const alive = useRef(true);

  const resolve = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const reply = await request("play", { bvid: item.bvid, cid: item.cid });
      if (!alive.current) {
        return;
      }
      resolvedAt.current = Date.now();
      setAttempt(0);
      setPlay(reply.play);
    } catch (failure) {
      if (alive.current) {
        setLoading(false);
        setError(failure?.message || "取播放地址失败");
      }
    }
  }, [request, item.bvid, item.cid]);

  useEffect(() => {
    alive.current = true;
    resolve();
    return () => {
      alive.current = false;
    };
  }, [resolve]);

  const onVideoError = () => {
    const video = videoRef.current;
    if (video?.currentTime > 0) {
      resumeAt.current = video.currentTime;
    }
    if (play && attempt + 1 < play.urls.length) {
      setAttempt(attempt + 1);
      return;
    }
    if (Date.now() - resolvedAt.current > 60_000) {
      resolve();
      return;
    }
    setLoading(false);
    setError("这个视频在这里放不了：B站 给的几个地址都打不开。");
  };

  const onLoadedMetadata = () => {
    const video = videoRef.current;
    if (video && resumeAt.current > 0) {
      video.currentTime = resumeAt.current;
      resumeAt.current = 0;
    }
  };

  const covered = loading || error;
  return (
    <section className="tvWatch" aria-label={`正在播放：${item.title}`}>
      <div className="tvScreen" ref={screenRef}>
        {play && !error ? (
          <video
            ref={videoRef}
            src={play.urls[attempt]}
            controls
            autoPlay
            playsInline
            preload="auto"
            onError={onVideoError}
            onLoadedMetadata={onLoadedMetadata}
            onLoadedData={() => setLoading(false)}
            onEnded={() => (next ? onPlay(next) : undefined)}
          />
        ) : null}
        {covered ? <img className="tvScreenPoster" src={sizedImage(item.cover, 960, 540)} alt="" referrerPolicy="no-referrer" /> : null}
        {loading && !error ? (
          <div className="tvScreenNote" role="status">
            <span className="tvSpinner" aria-hidden="true" />
            <span>正在载入</span>
          </div>
        ) : null}
        {error ? (
          <div className="tvScreenNote" role="alert">
            <p>{error}</p>
            <div className="tvScreenActions">
              <button type="button" className="obsAction primary" onClick={resolve}>重试</button>
              <a className="obsAction" href={videoPage(item.bvid)} target="_blank" rel="noreferrer">去 B站 看</a>
            </div>
          </div>
        ) : null}
      </div>
      <div className="tvStageInfo">
        <h3>{item.title}</h3>
        <p className="tvStageMeta">
          {item.authorFace ? <img src={sizedImage(item.authorFace, 48, 48)} alt="" referrerPolicy="no-referrer" /> : null}
          <span className="tvStageAuthor">{item.author}</span>
          <span>{formatCount(item.views)} 播放</span>
          <span>{formatCount(item.danmaku)} 弹幕</span>
          {item.pubdate ? <span>{formatAge(item.pubdate)}</span> : null}
          {play?.quality ? <span className="tvStageQuality">{play.quality}</span> : null}
        </p>
        <div className="tvStageActions">
          <button type="button" className="obsAction primary" onClick={() => onPlay(next)} disabled={!next}>下一个</button>
          <a className="obsAction" href={videoPage(item.bvid)} target="_blank" rel="noreferrer">在 B站 打开</a>
          <button type="button" className="obsAction" onClick={onClose}>收起</button>
        </div>
      </div>
    </section>
  );
}

// Scan to sign the storage node in to Bilibili. The node keeps the login's key and the
// cookies; the page only draws the address as a QR code (drawn here, so no outside
// service ever sees it).
function LoginDialog({ request, onSignedIn, onClose }) {
  const [state, setState] = useState({ status: "starting" });
  const [url, setUrl] = useState("");
  const closeRef = useRef(null);
  const handlers = useRef({ onSignedIn, onClose });
  handlers.current = { onSignedIn, onClose };

  const start = useCallback(async () => {
    setState({ status: "starting" });
    try {
      const reply = await request("login-start");
      setUrl(reply.login?.url || "");
      setState({ status: "waiting" });
    } catch (error) {
      setState({ status: "error", message: error?.message || "取二维码失败" });
    }
  }, [request]);

  useEffect(() => {
    start();
  }, [start]);

  // Ask how the scan is going every two seconds while there is something to wait for.
  useEffect(() => {
    if (state.status !== "waiting" && state.status !== "scanned") {
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const reply = await request("login-poll");
        if (cancelled) {
          return;
        }
        const login = reply.login || {};
        if (login.status === "success") {
          handlers.current.onSignedIn(reply.account);
        } else if (login.status === "waiting" || login.status === "scanned") {
          setState({ status: login.status });
        } else if (login.status === "error") {
          setState({ status: "error", message: login.message || "登录失败" });
        } else {
          setState({ status: "expired" });
        }
      } catch (error) {
        if (!cancelled) {
          setState({ status: "error", message: error?.message || "存储节点没有回应" });
        }
      }
    }, LOGIN_POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state, request]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const { status } = state;
  return (
    <div
      className="tvLoginBackdrop"
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="tvLogin"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tvLoginTitle"
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Escape") {
            onClose();
          }
        }}
      >
        <h3 id="tvLoginTitle">扫码登录 B站</h3>
        <p>用哔哩哔哩 App 扫码。登录的是存储节点上的共享账号：大家在 TV 里看到它的推荐，机器人下载 B站 视频也用它。</p>
        <div className="tvLoginCode">
          {url ? <QrCode text={url} /> : <span className="tvSpinner dark" aria-hidden="true" />}
          {status === "scanned" || status === "expired" || status === "error" ? (
            <div className="tvLoginOver">
              {status === "scanned" ? <b>已扫码，请在手机上确认</b> : null}
              {status === "expired" ? (
                <>
                  <b>二维码已过期</b>
                  <button type="button" className="obsAction primary" onClick={start}>换一张</button>
                </>
              ) : null}
              {status === "error" ? (
                <>
                  <b>{state.message}</b>
                  <button type="button" className="obsAction primary" onClick={start}>重试</button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        <p className="tvLoginStatus" aria-live="polite">
          {status === "starting" ? "正在取二维码…" : status === "waiting" ? "等待扫码，二维码三分钟内有效" : status === "scanned" ? "已扫码，等手机上确认" : ""}
        </p>
        <button ref={closeRef} type="button" className="obsAction" onClick={onClose}>取消</button>
      </div>
    </div>
  );
}

function QrCode({ text }) {
  const { size, path } = useMemo(() => {
    const { data } = encode(text, { ecc: "M", border: 0 });
    return { size: data.length, path: qrPath(data) };
  }, [text]);
  // Four modules of quiet zone round the code, as scanners expect.
  const quiet = 4;
  const box = size + quiet * 2;
  return (
    <svg className="tvQr" viewBox={`${-quiet} ${-quiet} ${box} ${box}`} role="img" aria-label="B站 登录二维码" shapeRendering="crispEdges">
      <rect x={-quiet} y={-quiet} width={box} height={box} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
