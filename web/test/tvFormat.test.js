import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from 'uqr';
import { formatAge, formatCount, formatDuration, mergeFeed, qrPath, sizedImage } from '../src/components/tvFormat.js';

test('counts and durations read as on Bilibili', () => {
  assert.deepEqual([0, 9876, 12345, 1000911, 99999, 340000000].map(formatCount), ['0', '9876', '1.2万', '100.1万', '10万', '3.4亿']);
  assert.deepEqual([0, 59, 146, 3529, 3723].map(formatDuration), ['0:00', '0:59', '2:26', '58:49', '1:02:03']);
});

test('how long ago a video went up', () => {
  const now = new Date(2026, 11, 4, 15, 0).getTime();
  const at = (date) => Math.floor(date.getTime() / 1000);
  assert.equal(formatAge(at(new Date(2026, 11, 4, 14, 55)), now), '5分钟前');
  assert.equal(formatAge(at(new Date(2026, 11, 4, 12, 0)), now), '3小时前');
  assert.equal(formatAge(at(new Date(2026, 11, 3, 9, 0)), now), '昨天');
  assert.equal(formatAge(at(new Date(2026, 3, 18, 9, 0)), now), '4-18');
  assert.equal(formatAge(at(new Date(2024, 3, 18, 9, 0)), now), '2024-4-18');
  assert.equal(formatAge(0, now), '');
});

test('pictures are asked at the size shown, once', () => {
  assert.equal(sizedImage('https://i0.hdslb.com/bfs/archive/a.jpg', 640, 360), 'https://i0.hdslb.com/bfs/archive/a.jpg@640w_360h_1c.webp');
  assert.equal(sizedImage('https://i0.hdslb.com/bfs/archive/a.jpg@100w.webp', 640, 360), 'https://i0.hdslb.com/bfs/archive/a.jpg@100w.webp');
  assert.equal(sizedImage('', 640, 360), '');
});

test('a new page joins the feed without repeats', () => {
  const shown = [{ bvid: 'A' }, { bvid: 'B' }];
  assert.deepEqual(mergeFeed(shown, [{ bvid: 'B' }, { bvid: 'C' }, { bvid: 'C' }]).map((item) => item.bvid), ['A', 'B', 'C']);
});

test('the QR path draws exactly the dark modules', () => {
  assert.equal(qrPath([[true, true, false], [false, true, true], [false, false, false]]), 'M0 0h2v1h-2zM1 1h2v1h-2z');
  // A login-sized address: every dark module lands inside one run, and no light one does.
  const { data } = encode('https://account.bilibili.com/h5/account-h5/auth/scan-web?navhide=1&callback=close&qrcode_key=0123456789abcdef0123456789abcdef&from=', { ecc: 'M', border: 0 });
  const covered = data.map((row) => row.map(() => false));
  for (const [, x, y, run] of qrPath(data).matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let i = 0; i < Number(run); i += 1) covered[Number(y)][Number(x) + i] = true;
  }
  assert.deepEqual(covered, data);
});
