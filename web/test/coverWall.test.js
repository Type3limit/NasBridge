import test from 'node:test';
import assert from 'node:assert/strict';
import { dealRows, fitCover, fitRows, settleItems } from '../src/fx/coverWallLayout.js';

// The two walls' settings in CoverWall.jsx.
const EXPLORER = { tall: 1, minTile: 88, maxTile: 170, maxRows: 4, minCover: 190, maxCover: 340 };
const POSTER = { tall: 1.5, minTile: 64, maxTile: 112, maxRows: 3, minCover: 140, maxCover: 240 };
const item = (key, src = `${key}.jpg`) => ({ key, src });
const keys = (row) => row.map((entry) => entry.key).join('');

test('a few items: every row has them all, each starting further along', () => {
  const rows = dealRows(['a', 'b', 'c', 'd', 'e', 'f'].map((key) => item(key)), 3);
  assert.deepEqual(rows.map(keys), ['abcdef', 'cdefab', 'efabcd']);
});

test('plenty of items are dealt out between the rows', () => {
  const rows = dealRows(Array.from({ length: 24 }, (_, index) => item(String.fromCharCode(65 + index))), 3);
  assert.deepEqual(rows.map((row) => row.length), [8, 8, 8]);
  assert.equal(keys(rows[1]).slice(0, 3), 'BEH');
});

test('the cover takes about two fifths of the height, within its limits', () => {
  // The explorer at 1440×900 (a 1280×637 wall), at 1280×720, and the draw on a phone.
  assert.equal(fitCover({ width: 1280, height: 637 }, EXPLORER), 218);
  assert.equal(fitCover({ width: 1120, height: 457 }, EXPLORER), 190);
  // Narrow: two fifths of the width at most.
  assert.equal(fitCover({ width: 366, height: 742 }, POSTER), 154);
});

test('the rows fill the height under the cover', () => {
  assert.deepEqual(fitRows(354, EXPLORER), { rows: 3, tile: 99 });
  // Short: two rows rather than three of small tiles.
  assert.deepEqual(fitRows(201, EXPLORER), { rows: 2, tile: 82 });
  // Tall: a fourth row before tiles grow past their largest.
  assert.deepEqual(fitRows(771, EXPLORER), { rows: 4, tile: 170 });
  // Posters are half again as tall as they are wide.
  assert.deepEqual(fitRows(422, POSTER), { rows: 3, tile: 81 });
});

test('a filling folder joins the wall later; anything else at once', () => {
  const shown = ['a', 'b', 'c', 'd'].map((key) => item(key));
  // A new list with the same pictures.
  assert.equal(settleItems(shown, shown.map((entry) => ({ ...entry }))), 'same');
  // Thumbnails arriving: the same items and more.
  assert.equal(settleItems(shown, [item('a'), item('x'), item('b'), item('c'), item('d')]), 'later');
  // The wall appears as soon as there are four.
  assert.equal(settleItems(shown.slice(0, 3), shown), 'now');
  // Another folder, a changed picture, a removed one.
  assert.equal(settleItems(shown, ['p', 'q', 'r', 's', 't'].map((key) => item(key))), 'now');
  assert.equal(settleItems(shown, [item('a', 'a2.jpg'), item('b'), item('c'), item('d')]), 'now');
  assert.equal(settleItems(shown, shown.slice(0, 3)), 'now');
});
