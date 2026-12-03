import test from 'node:test';
import assert from 'node:assert/strict';
import { activeLineIndex, parseLyrics, playbackPosition } from '../src/components/lyrics.js';

const times = (parsed) => parsed.lines.map((line) => line.time);
const texts = (parsed) => parsed.lines.map((line) => line.text);

test('timed lines come back in order with their stamps in seconds', () => {
  const parsed = parseLyrics('[00:02.50]second\n[00:01.00]first\r\n[01:03.25]third');
  assert.equal(parsed.timed, true);
  assert.deepEqual(times(parsed), [1, 2.5, 63.25]);
  assert.deepEqual(texts(parsed), ['first', 'second', 'third']);
});

test('one-, two- and three-digit fractions and a colon separator all read the same', () => {
  const parsed = parseLyrics('[00:01.5]a\n[00:02.50]b\n[00:03.500]c\n[00:04:50]d\n[00:05]e');
  assert.deepEqual(times(parsed), [1.5, 2.5, 3.5, 4.5, 5]);
});

test('a line with several stamps is sung at each of them', () => {
  const parsed = parseLyrics('[00:10.00][00:30.00]chorus\n[00:20.00]verse');
  assert.deepEqual(times(parsed), [10, 20, 30]);
  assert.deepEqual(texts(parsed), ['chorus', 'verse', 'chorus']);
});

test('tag lines are dropped and [offset:] moves every line', () => {
  const sooner = parseLyrics('[ti:Song]\n[ar:Singer]\n[by:]\n[offset:500]\n[00:02.00]x\n[00:00.20]y');
  assert.deepEqual(texts(sooner), ['y', 'x']);
  assert.deepEqual(times(sooner), [0, 1.5]);
  assert.deepEqual(times(parseLyrics('[offset:-250]\n[00:02.00]x')), [2.25]);
});

test('lines that share a stamp, such as a translation, become one line', () => {
  const parsed = parseLyrics('[00:05.00]Hello\n[00:05.00]你好\n[00:07.00]Bye');
  assert.deepEqual(texts(parsed), ['Hello\n你好', 'Bye']);
});

test('entities are decoded, word stamps removed, and an empty stamped line kept', () => {
  const parsed = parseLyrics('[00:01.00]Don&apos;t &amp; won&#39;t\n[00:02.00]<00:02.00>Hel<00:02.40>lo\n[00:03.00]');
  assert.deepEqual(texts(parsed), ["Don't & won't", 'Hello', '']);
});

test('text without stamps comes back untimed, trimmed of extra blank lines', () => {
  const parsed = parseLyrics('\n\nline one\nline two\n\n\nline three\n\n');
  assert.equal(parsed.timed, false);
  assert.deepEqual(texts(parsed), ['line one', 'line two', '', 'line three']);
  assert.deepEqual(parseLyrics('').lines, []);
  assert.deepEqual(parseLyrics(null).lines, []);
});

test('the active line is the last one that has started', () => {
  const { lines } = parseLyrics('[00:01.00]a\n[00:02.00]b\n[00:04.00]c');
  assert.equal(activeLineIndex(lines, 0.5), -1);
  assert.equal(activeLineIndex(lines, 1), 0);
  assert.equal(activeLineIndex(lines, 3.99), 1);
  assert.equal(activeLineIndex(lines, 4), 2);
  assert.equal(activeLineIndex(lines, 600), 2);
  assert.equal(activeLineIndex([], 3), -1);
});

test('the clock moves on only while playing and stops at the end', () => {
  assert.equal(playbackPosition({ position: 10, at: 1000, playing: false }, 5000), 10);
  assert.equal(playbackPosition({ position: 10, at: 1000, playing: true }, 3500), 12.5);
  assert.equal(playbackPosition({ position: 10, at: 1000, playing: true, duration: 11 }, 9000), 11);
  assert.equal(playbackPosition({ position: 10, at: 1000, playing: true }, 500), 10);
  assert.equal(playbackPosition(null, 1000), 0);
});

test('a clock with a reach stops there until the next reading', () => {
  const clock = { position: 10, at: 1000, playing: true, maxAhead: 0.5 };
  assert.equal(playbackPosition(clock, 1300), 10.3);
  assert.equal(playbackPosition(clock, 4000), 10.5);
  assert.equal(playbackPosition({ ...clock, playing: false }, 4000), 10);
});
