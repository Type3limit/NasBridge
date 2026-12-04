import {
  clearBilibiliAuth,
  generateBilibiliLoginQr,
  getBilibiliHtml5PlayUrl,
  getBilibiliRecommendFeed,
  persistBilibiliAuth,
  pollBilibiliLoginQr,
  resolveBilibiliUserProfile
} from "./bot/tools/bilibiliApi.js";

/*
 * Bilibili for the web's TV page, done on the storage node: the node's one Bilibili
 * login (the bot's downloads use the same account), the home page's recommendations,
 * and where a video's mp4 is. The browser then plays it straight from Bilibili's CDN,
 * so no video passes through the node or the server.
 * Replies hold only what the page shows: never a cookie or the login's key. A failure
 * comes back as the reply's "error", in words for the page: the web takes an error
 * message from the node for a broken connection, and would reconnect and ask again.
 */

const REQUEST_TIMEOUT_MS = 10_000;
// A Bilibili login QR code is good for 180 s.
const LOGIN_TTL_MS = 180_000;
const FEED_PAGE_SIZE = 24;
const FEATURES = ["login", "feed", "play"];
// Bilibili's own mirrors serve the same signed path, for when the CDN host it picked fails.
const MIRROR_HOSTS = ["upos-sz-mirrorcos.bilivideo.com", "upos-sz-mirrorali.bilivideo.com", "upos-sz-mirrorhw.bilivideo.com"];
const BVID = /^BV[0-9A-Za-z]{10}$/;

const BILIBILI_API = {
  clearBilibiliAuth,
  generateBilibiliLoginQr,
  getBilibiliHtml5PlayUrl,
  getBilibiliRecommendFeed,
  persistBilibiliAuth,
  pollBilibiliLoginQr,
  resolveBilibiliUserProfile
};

// The page is https: Bilibili's http addresses (covers, mostly) are asked over https.
function https(url) {
  const text = String(url || "").trim();
  if (text.startsWith("//")) {
    return `https:${text}`;
  }
  return text.replace(/^http:\/\//i, "https://");
}

// A card of the feed, or null for what the page does not play: ads, live rooms, shows.
export function slimFeedItem(item) {
  if (item?.goto !== "av" || item.business_info || !BVID.test(String(item.bvid || "")) || !(Number(item.cid) > 0)) {
    return null;
  }
  return {
    bvid: item.bvid,
    cid: Number(item.cid),
    title: String(item.title || ""),
    cover: https(item.pic),
    duration: Number(item.duration) || 0,
    pubdate: Number(item.pubdate) || 0,
    author: String(item.owner?.name || ""),
    authorFace: https(item.owner?.face),
    views: Number(item.stat?.view) || 0,
    danmaku: Number(item.stat?.danmaku) || 0,
    reason: String(item.rcmd_reason?.content || "")
  };
}

// Where the browser may fetch a video's mp4, best first: the host Bilibili picked, its
// backups, then the same signed path on Bilibili's mirrors.
export function playCandidates(segment) {
  const given = [segment?.url, ...(Array.isArray(segment?.backup_url) ? segment.backup_url : [])]
    .map(https)
    .filter((href) => href.startsWith("https://"));
  const urls = [...new Set(given)];
  const upos = urls.map((href) => new URL(href)).find((url) => url.pathname.startsWith("/upgcxcode/"));
  for (const host of upos ? MIRROR_HOSTS : []) {
    const mirror = new URL(upos);
    mirror.hostname = host;
    mirror.port = "";
    if (!urls.includes(mirror.href)) {
      urls.push(mirror.href);
    }
  }
  return urls;
}

function qualityLabel(data) {
  const index = (Array.isArray(data?.accept_quality) ? data.accept_quality : []).indexOf(data?.quality);
  return index >= 0 ? String(data.accept_description?.[index] || "") : "";
}

// Bilibili's refusals said plainly for the page.
export function readableError(error) {
  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    return "B站 10 秒没有响应，稍后再试";
  }
  const message = String(error?.message || error || "");
  if (message === "fetch failed") {
    return "存储节点连不上 B站，看看节点的网络";
  }
  const refused = message.match(/^bilibili (?:api|passport) request failed: (\d+)/);
  if (refused) {
    return refused[1] === "412" ? "B站 拦下了这次请求（HTTP 412，风控），过几分钟再试" : `B站 拒绝了请求（HTTP ${refused[1]}）`;
  }
  const match = message.match(/^bilibili (?:api|passport) error (-?\d+):\s*(.*)$/);
  if (!match) {
    return message || "B站 请求出错";
  }
  const code = Number(match[1]);
  if (code === -352 || code === -412) {
    return `B站 拦下了这次请求（${code}，风控），过几分钟再试；登录账号后一般会少很多`;
  }
  if (code === -404 || code === 62002 || code === 62004) {
    return "这个视频不存在、已删除或还没公开";
  }
  return `B站 返回 ${code}：${match[2] || "请求失败"}`;
}

export function createBilibiliTv({ appDataRoot, api = BILIBILI_API, now = () => Date.now(), logger = () => {} } = {}) {
  const store = { appDataRoot };
  // The login under way. Its key and cookies stay here: the page only gets the address to draw.
  let login = null;

  async function account(signal) {
    const user = await api.resolveBilibiliUserProfile({ ...store, signal });
    return user
      ? { loggedIn: true, name: String(user.uname || ""), face: https(user.face), level: Number(user.level) || 0 }
      : { loggedIn: false };
  }

  const actions = {
    async status(message, signal) {
      return { account: await account(signal) };
    },

    async "login-start"(message, signal) {
      const qr = await api.generateBilibiliLoginQr({ signal });
      login = { key: qr.qrcodeKey, cookieHeader: qr.cookieHeader, startedAt: now() };
      return { login: { status: "waiting", url: String(qr.loginUrl || ""), expiresAt: login.startedAt + LOGIN_TTL_MS } };
    },

    async "login-poll"(message, signal) {
      if (!login) {
        return { login: { status: "idle" } };
      }
      if (now() - login.startedAt > LOGIN_TTL_MS) {
        login = null;
        return { login: { status: "expired" } };
      }
      const result = await api.pollBilibiliLoginQr(login.key, { signal, cookieHeader: login.cookieHeader });
      if (result.code === 86101) {
        return { login: { status: "waiting" } };
      }
      if (result.code === 86090) {
        return { login: { status: "scanned" } };
      }
      if (result.code === 86038) {
        login = null;
        return { login: { status: "expired" } };
      }
      if (result.code === 0 && Array.isArray(result.cookies) && result.cookies.length) {
        login = null;
        await api.persistBilibiliAuth(store, result.cookies, null);
        logger("signed in from the TV page");
        return { login: { status: "success" }, account: await account(signal) };
      }
      return { login: { status: "error", message: `B站 返回 ${result.code}${result.message ? `：${result.message}` : ""}` } };
    },

    async logout() {
      login = null;
      await api.clearBilibiliAuth(store);
      logger("signed out from the TV page");
      return { account: { loggedIn: false } };
    },

    async feed(message, signal) {
      const page = Math.max(1, Math.floor(Number(message.page) || 1));
      const items = await api.getBilibiliRecommendFeed({ page, pageSize: FEED_PAGE_SIZE, signal });
      return { page, items: items.map(slimFeedItem).filter(Boolean) };
    },

    async play(message, signal) {
      const bvid = String(message.bvid || "");
      const cid = Math.floor(Number(message.cid) || 0);
      if (!BVID.test(bvid) || cid <= 0) {
        throw new Error("视频编号不对");
      }
      const data = await api.getBilibiliHtml5PlayUrl({ bvid, cid, signal });
      const urls = playCandidates(Array.isArray(data?.durl) ? data.durl[0] : null);
      if (!urls.length) {
        throw new Error("B站 没有给出这个视频的播放地址");
      }
      const deadline = Number(new URL(urls[0]).searchParams.get("deadline")) || 0;
      return {
        play: {
          bvid,
          cid,
          urls,
          quality: qualityLabel(data),
          duration: Math.round((Number(data?.timelength) || 0) / 1000),
          expiresAt: deadline * 1000
        }
      };
    }
  };

  return {
    async handleControlMessage(message = {}) {
      const action = String(message.action || "status");
      const reply = { type: "bilibili-tv-result", requestId: String(message.requestId || ""), action, features: FEATURES };
      if (!Object.hasOwn(actions, action)) {
        return { ...reply, error: `存储节点不认识这个 B站 操作：${action}` };
      }
      try {
        return { ...reply, ...(await actions[action](message, AbortSignal.timeout(REQUEST_TIMEOUT_MS))) };
      } catch (error) {
        return { ...reply, error: readableError(error) };
      }
    }
  };
}
