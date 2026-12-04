import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBilibiliTv, playCandidates, readableError, slimFeedItem } from '../src/bilibiliTv.js';
import { getBilibiliRecommendFeed } from '../src/bot/tools/bilibiliApi.js';

const video = (bvid = 'BV1mtWy6NEJH', extra = {}) => ({
  goto: 'av', bvid, cid: 101, title: '标题', pic: 'http://i0.hdslb.com/bfs/archive/a.jpg', duration: 146, pubdate: 1794838059,
  owner: { name: 'UP', face: 'https://i1.hdslb.com/bfs/face/b.jpg', mid: 7 }, stat: { view: 12345, danmaku: 67, like: 89 },
  rcmd_reason: { content: '2万点赞' }, business_info: null, ...extra
});
const PLAY_PATH = '/upgcxcode/62/38/1/1-1-16.mp4?e=ig8&deadline=1794845259&upsig=x';

// A stand-in for the Bilibili helpers: the polls answer in turn; `calls` records what reached them.
function fakeApi({ polls = [], loggedIn = false, feed = [], play = null } = {}) {
  const calls = [];
  const state = { loggedIn };
  return {
    calls,
    state,
    async generateBilibiliLoginQr() {
      return { loginUrl: 'https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=KEY123', qrcodeKey: 'KEY123', cookieHeader: 'buvid3=QRSESSION', imageUrl: 'https://api.qrserver.com/v1/create-qr-code/?data=x' };
    },
    async pollBilibiliLoginQr(key, options) {
      calls.push(['poll', key, options.cookieHeader]);
      return polls.shift();
    },
    async persistBilibiliAuth(store, cookies) {
      calls.push(['persist', store.appDataRoot, cookies.map((cookie) => cookie.name)]);
      state.loggedIn = true;
    },
    async clearBilibiliAuth(store) {
      calls.push(['clear', store.appDataRoot]);
      state.loggedIn = false;
    },
    async resolveBilibiliUserProfile() {
      return state.loggedIn ? { uname: '共享号', face: 'http://i2.hdslb.com/bfs/face/c.jpg', level: 5, mid: 42 } : null;
    },
    async getBilibiliRecommendFeed(options) {
      calls.push(['feed', options.page, options.pageSize]);
      return feed;
    },
    async getBilibiliHtml5PlayUrl(options) {
      calls.push(['play', options.bvid, options.cid]);
      return play;
    }
  };
}

test('the feed keeps videos, asked over https, and leaves out ads, live rooms and shows', () => {
  assert.deepEqual(slimFeedItem(video()), {
    bvid: 'BV1mtWy6NEJH', cid: 101, title: '标题', cover: 'https://i0.hdslb.com/bfs/archive/a.jpg', duration: 146, pubdate: 1794838059,
    author: 'UP', authorFace: 'https://i1.hdslb.com/bfs/face/b.jpg', views: 12345, danmaku: 67, reason: '2万点赞'
  });
  assert.equal(slimFeedItem({ goto: 'ad', id: 1 }), null);
  assert.equal(slimFeedItem({ goto: 'live', room_info: {} }), null);
  assert.equal(slimFeedItem(video('BV1mtWy6NEJH', { business_info: { id: 3 } })), null);
  assert.equal(slimFeedItem(video('BV1mtWy6NEJH', { cid: 0 })), null);
  assert.equal(slimFeedItem(video('not-a-bvid')), null);
});

test('where to play from: the host Bilibili chose, its backups, then the mirrors', () => {
  const urls = playCandidates({
    url: `https://cn-sccd-ct-02-16.bilivideo.com${PLAY_PATH}`,
    backup_url: [`http://upos-sz-mirrorali.bilivideo.com${PLAY_PATH}`, 'http://xy1x2x3x4xy.mcdn.bilivideo.cn:4483/v1/resource/x.mp4']
  });
  assert.deepEqual(urls.map((href) => new URL(href).host), [
    'cn-sccd-ct-02-16.bilivideo.com',
    'upos-sz-mirrorali.bilivideo.com',
    'xy1x2x3x4xy.mcdn.bilivideo.cn:4483',
    'upos-sz-mirrorcos.bilivideo.com',
    'upos-sz-mirrorhw.bilivideo.com'
  ]);
  assert.ok(urls.every((href) => href.startsWith('https://')));
  assert.ok(urls.every((href) => href.includes('upsig=x') || href.includes('/v1/resource/')));
  // A path the mirrors do not serve gets no mirrors.
  assert.deepEqual(playCandidates({ url: 'https://xy1x2x3x4xy.mcdn.bilivideo.cn:4483/v1/resource/x.mp4' }), ['https://xy1x2x3x4xy.mcdn.bilivideo.cn:4483/v1/resource/x.mp4']);
  assert.deepEqual(playCandidates(null), []);
});

test('sign-in: the page gets the address to draw, never the login key or a cookie', async () => {
  const cookies = [{ name: 'SESSDATA', value: 'SESS-SECRET' }, { name: 'bili_jct', value: 'JCT-SECRET' }];
  const api = fakeApi({ polls: [{ code: 86101 }, { code: 86090 }, { code: 0, cookies, cookieHeader: 'SESSDATA=SESS-SECRET' }] });
  const tv = createBilibiliTv({ appDataRoot: '/nas/.nas-bot', api, now: () => 1000 });
  const replies = [];
  const send = async (action) => {
    const reply = await tv.handleControlMessage({ type: 'bilibili-tv', requestId: `r-${action}`, action });
    replies.push(reply);
    return reply;
  };

  assert.deepEqual((await send('status')).account, { loggedIn: false });
  const started = await send('login-start');
  assert.deepEqual(started.login, { status: 'waiting', url: 'https://account.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=KEY123', expiresAt: 181000 });
  assert.equal((await send('login-poll')).login.status, 'waiting');
  assert.equal((await send('login-poll')).login.status, 'scanned');
  const done = await send('login-poll');
  assert.deepEqual(done.login, { status: 'success' });
  assert.deepEqual(done.account, { loggedIn: true, name: '共享号', face: 'https://i2.hdslb.com/bfs/face/c.jpg', level: 5 });
  // The polls carried the code's own session; the cookies went to the store, not to the page.
  assert.deepEqual(api.calls.filter(([kind]) => kind === 'poll').map(([, key, header]) => `${key} ${header}`), ['KEY123 buvid3=QRSESSION', 'KEY123 buvid3=QRSESSION', 'KEY123 buvid3=QRSESSION']);
  assert.deepEqual(api.calls.find(([kind]) => kind === 'persist'), ['persist', '/nas/.nas-bot', ['SESSDATA', 'bili_jct']]);
  const sent = JSON.stringify(replies);
  for (const secret of ['SESS-SECRET', 'JCT-SECRET', 'QRSESSION', 'qrserver', '"KEY123"', 'mid']) {
    assert.ok(!sent.includes(secret), `a reply carried ${secret}`);
  }
  assert.ok(replies.every((reply) => reply.type === 'bilibili-tv-result' && reply.requestId === `r-${reply.action}`));
  // The login is over: polling again finds none.
  assert.deepEqual((await send('login-poll')).login, { status: 'idle' });
  assert.deepEqual((await send('logout')).account, { loggedIn: false });
  assert.deepEqual(api.calls.at(-1), ['clear', '/nas/.nas-bot']);
});

test('a QR code goes stale after three minutes, or when Bilibili says so', async () => {
  let clock = 0;
  const api = fakeApi({ polls: [{ code: 86038 }] });
  const tv = createBilibiliTv({ appDataRoot: '/nas/.nas-bot', api, now: () => clock });
  await tv.handleControlMessage({ action: 'login-start' });
  clock = 181_000;
  assert.deepEqual((await tv.handleControlMessage({ action: 'login-poll' })).login, { status: 'expired' });
  assert.deepEqual((await tv.handleControlMessage({ action: 'login-poll' })).login, { status: 'idle' });
  await tv.handleControlMessage({ action: 'login-start' });
  assert.deepEqual((await tv.handleControlMessage({ action: 'login-poll' })).login, { status: 'expired' });
  assert.equal(api.calls.filter(([kind]) => kind === 'poll').length, 1);
});

test('feed pages and play addresses', async () => {
  const api = fakeApi({
    feed: [video('BV1mtWy6NEJH'), { goto: 'ad' }, video('BV18kkBzjEwM')],
    play: { quality: 64, accept_quality: [64, 16], accept_description: ['高清 720P', '流畅 360P'], timelength: 146133, durl: [{ url: `https://cn-sccd-ct-02-16.bilivideo.com${PLAY_PATH}` }] }
  });
  const tv = createBilibiliTv({ appDataRoot: '/nas/.nas-bot', api });
  const feed = await tv.handleControlMessage({ action: 'feed', page: 3 });
  assert.equal(feed.page, 3);
  assert.deepEqual(feed.items.map((item) => item.bvid), ['BV1mtWy6NEJH', 'BV18kkBzjEwM']);
  assert.deepEqual(feed.features, ['login', 'feed', 'play']);
  const { play } = await tv.handleControlMessage({ action: 'play', bvid: 'BV1mtWy6NEJH', cid: '101' });
  assert.equal(play.quality, '高清 720P');
  assert.equal(play.duration, 146);
  assert.equal(play.expiresAt, 1794845259000);
  assert.equal(play.urls.length, 4);
  assert.deepEqual(api.calls.filter(([kind]) => kind !== 'poll'), [['feed', 3, 24], ['play', 'BV1mtWy6NEJH', 101]]);
  // Failures come back in the reply, never as a thrown error (see the module's note).
  assert.equal((await tv.handleControlMessage({ action: 'play', bvid: 'BV1"><script>', cid: 1, requestId: 'r9' })).error, '视频编号不对');
  const unknown = await tv.handleControlMessage({ action: 'delete-everything', requestId: 'r10' });
  assert.match(unknown.error, /不认识/);
  assert.equal(unknown.requestId, 'r10');
});

test('Bilibili refusals are said plainly', () => {
  assert.match(readableError(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })), /10 秒没有响应/);
  assert.match(readableError(new Error('bilibili api error -352: 风控校验失败')), /-352，风控/);
  assert.equal(readableError(new Error('bilibili api error -404: 啥都木有')), '这个视频不存在、已删除或还没公开');
  assert.equal(readableError(new Error('bilibili api error 87008: 当前视频为充电专属视频')), 'B站 返回 87008：当前视频为充电专属视频');
  assert.equal(readableError(new Error('bilibili api request failed: 412 Precondition Failed')), 'B站 拦下了这次请求（HTTP 412，风控），过几分钟再试');
  assert.equal(readableError(new Error('bilibili passport request failed: 503 Service Unavailable')), 'B站 拒绝了请求（HTTP 503）');
  assert.equal(readableError(new TypeError('fetch failed')), '存储节点连不上 B站，看看节点的网络');
  assert.equal(readableError(new Error('bvid and cid are required')), 'bvid and cid are required');
});

test('signed requests work without a login: nav answers -101 and still gives the keys', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-wbi-'));
  const saved = { fetch: globalThis.fetch, cookieFile: process.env.BOT_BILIBILI_COOKIE_FILE };
  process.env.BOT_BILIBILI_COOKIE_FILE = path.join(dir, 'none.json');
  const asked = [];
  globalThis.fetch = async (url) => {
    const href = new URL(String(url));
    asked.push(href);
    const body = href.pathname === '/x/web-interface/nav'
      ? { code: -101, message: '账号未登录', data: { isLogin: false, wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } } }
      : { code: 0, data: { item: [video()] } };
    return { ok: true, status: 200, statusText: 'OK', headers: { getSetCookie: () => [], get: () => null }, json: async () => body };
  };
  t.after(() => {
    globalThis.fetch = saved.fetch;
    if (saved.cookieFile === undefined) {
      delete process.env.BOT_BILIBILI_COOKIE_FILE;
    } else {
      process.env.BOT_BILIBILI_COOKIE_FILE = saved.cookieFile;
    }
  });
  const items = await getBilibiliRecommendFeed({ page: 1 });
  assert.equal(items.length, 1);
  const feedUrl = asked.find((href) => href.pathname.endsWith('/feed/rcmd'));
  assert.match(feedUrl.searchParams.get('w_rid'), /^[0-9a-f]{32}$/);
  assert.match(feedUrl.searchParams.get('wts'), /^\d{10}$/);
  assert.equal(feedUrl.searchParams.get('ps'), '24');
});
