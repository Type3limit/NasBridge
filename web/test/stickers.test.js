import test from 'node:test';
import assert from 'node:assert/strict';
import { STICKER_MOODS, STICKER_PACKS, filterStickers, isStickerCard, stickerCard, stickerLabel, unpackStickerPack } from '../src/components/stickers.js';

const pack = STICKER_PACKS[0];
const data = {
  groups: ['DeepSeek娘', 'Claude娘'],
  items: [
    ['001', '真当我是便宜货啊', 0, '气鼓鼓'],
    ['002', '又错了，我再换另一种方法', 0, '委屈落泪'],
    ['508', '', 1],
    ['../x', 'bad id', 0],
    'not a row'
  ]
};

test('the index unpacks into stickers; rows with a bad id are dropped', () => {
  const stickers = unpackStickerPack(pack, data);
  assert.deepEqual(stickers.map((sticker) => sticker.id), ['001', '002', '508']);
  // A sticker with no caption is called by its character.
  assert.equal(stickers[2].title, 'Claude娘');
});

test('search needs every word, and a mood narrows it', () => {
  const stickers = unpackStickerPack(pack, data);
  assert.deepEqual(filterStickers(stickers, { query: '便宜' }).map((sticker) => sticker.id), ['001']);
  assert.deepEqual(filterStickers(stickers, { query: 'claude' }).map((sticker) => sticker.id), ['508']);
  assert.deepEqual(filterStickers(stickers, { query: '便宜 落泪' }), []);
  const cry = STICKER_MOODS.find((mood) => mood.key === 'cry');
  assert.deepEqual(filterStickers(stickers, { mood: cry }).map((sticker) => sticker.id), ['002']);
});

test('a sent sticker is a card the server keeps, and only known pictures count as stickers', () => {
  const [sticker] = unpackStickerPack(pack, data);
  const card = stickerCard(pack, sticker);
  assert.equal(card.type, 'sticker');
  assert.equal(card.imageUrl, 'https://img.aigengtu.com/0_preview/meme/001.webp');
  // The server drops a card with no title, body or picture; this one has all but body.
  assert.ok(card.title && card.imageUrl);
  assert.equal(isStickerCard(card), true);
  assert.equal(isStickerCard({ ...card, imageUrl: 'https://example.com/a.webp' }), false);
  assert.equal(isStickerCard({ ...card, imageUrl: 'https://img.aigengtu.com/0_preview/meme/001.webp?x=1' }), false);
  assert.equal(isStickerCard({ ...card, type: 'bot-status' }), false);
  assert.equal(stickerLabel(card), '[表情] 真当我是便宜货啊');
});
