// The cover wall's arithmetic (CoverWall.jsx), kept apart so it can be tested.

// The stylesheet's room around the tiles (keep in step with fx.css): 8px above
// and below each tile, rows 4px apart; about this much padding and border
// round the feature.
export const ROW_PAD = 16;
export const ROW_GAP = 4;
export const FEATURE_PAD = 50;

// Rows from the items: dealt in turn when there are plenty; otherwise every row
// has them all, each starting further along, so neighbors do not line up.
export function dealRows(items, rowCount) {
  if (!items.length) return [];
  if (items.length >= rowCount * 8) {
    return Array.from({ length: rowCount }, (_, row) => items.filter((_, index) => index % rowCount === row));
  }
  return Array.from({ length: rowCount }, (_, row) => {
    const shift = Math.floor((row * items.length) / rowCount);
    return [...items.slice(shift), ...items.slice(0, shift)];
  });
}

// The cover's width in a wall of this size: about two fifths of the height,
// at most two fifths of the width. fit.tall is a tile's height over its width.
export function fitCover(box, fit) {
  const width = (box.height * 0.42 - FEATURE_PAD) / fit.tall;
  return Math.round(Math.max(fit.minCover, Math.min(width, fit.maxCover, box.width * 0.42)));
}

// Rows for the height left under the feature: three, two if that keeps the
// tiles from getting too small, more while there is room for full-size tiles.
export function fitRows(height, fit) {
  const tileFor = rows => (height - rows * ROW_PAD - (rows - 1) * ROW_GAP) / (rows * fit.tall);
  let rows = 3;
  while (rows > 2 && tileFor(rows) < fit.minTile) rows -= 1;
  while (rows < fit.maxRows && tileFor(rows) > fit.maxTile && tileFor(rows + 1) >= fit.minTile) rows += 1;
  return { rows, tile: Math.floor(Math.max(fit.minTile * 0.8, Math.min(fit.maxTile, tileFor(rows)))) };
}

// What to do with a new list of items while the wall shows `shown`: "same" when
// no picture changed; "later" while the folder is filling up (the same items and
// more, as thumbnails arrive one by one), so the rows are dealt again once
// rather than at every thumbnail; otherwise "now".
export function settleItems(shown, items) {
  if (items.length === shown.length && items.every((item, index) => item.key === shown[index].key && item.src === shown[index].src)) {
    return "same";
  }
  const keys = new Set(items.map(item => item.key));
  return shown.length >= 4 && items.length > shown.length && shown.every(item => keys.has(item.key)) ? "later" : "now";
}
