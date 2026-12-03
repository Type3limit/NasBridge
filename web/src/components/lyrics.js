/*
 * Lyrics as the storage node sends them: LRC text from QQ Music or
 * lrclib.net, each line led by one or more [mm:ss.xx] stamps. parseLyrics
 * turns that into timed lines; text without stamps comes back untimed, to
 * show as it is. Plain functions, so the deck and the tests share them.
 */

// Stamps lead the line, one after another: [01:02.34][02:10.00]text.
const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/y;
// A tag line such as [ti:Song], [ar:Singer] or [offset:+200].
const TAG = /^\[([a-z]+):([^\]]*)\]$/i;
// Word stamps inside a line (enhanced LRC): <01:02.34>.
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

// { timed, lines: [{ time, text }] }, time in seconds (null when untimed).
// Lines that share a stamp (an original and its translation) become one line.
export function parseLyrics(source) {
  const text = decodeEntities(String(source || "")).replace(/\r\n?/g, "\n");
  let offsetMs = 0;
  const timed = [];
  const plain = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const tag = TAG.exec(line);
    if (tag) {
      if (tag[1].toLowerCase() === "offset") {
        offsetMs = Number(tag[2]) || 0;
      }
      continue;
    }
    const times = [];
    let end = 0;
    STAMP.lastIndex = 0;
    for (let match = STAMP.exec(line); match; match = STAMP.exec(line)) {
      const fraction = match[3] ? Number(match[3]) / 10 ** match[3].length : 0;
      times.push(Number(match[1]) * 60 + Number(match[2]) + fraction);
      end = STAMP.lastIndex;
    }
    const body = line.slice(end).replace(WORD_STAMP, "").trim();
    if (times.length) {
      for (const time of times) {
        timed.push({ time, text: body });
      }
    } else {
      plain.push(body);
    }
  }

  if (timed.length) {
    // A positive offset makes the lyrics come sooner.
    const shift = offsetMs / 1000;
    const lines = [];
    for (const line of timed.map((item) => ({ time: Math.max(0, item.time - shift), text: item.text })).sort((a, b) => a.time - b.time)) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.time - line.time) < 0.001) {
        last.text = [last.text, line.text].filter(Boolean).join("\n");
      } else {
        lines.push(line);
      }
    }
    return { timed: true, lines };
  }

  // Untimed: keep paragraph breaks, but not runs of them or at either end.
  const lines = [];
  for (const body of plain) {
    if (body || (lines.length && lines[lines.length - 1].text)) {
      lines.push({ time: null, text: body });
    }
  }
  while (lines.length && !lines[lines.length - 1].text) {
    lines.pop();
  }
  return { timed: false, lines };
}

// The line being sung at `seconds`: the last one that has started, or -1.
export function activeLineIndex(lines, seconds) {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].time <= seconds) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

// Where the song is at `now` (performance.now() time), from a clock
// { position, at, playing, duration, maxAhead }: the position read at `at`,
// moving on while playing, never past the end, and never more than
// `maxAhead` seconds past the reading when the clock has one.
export function playbackPosition(clock, now) {
  if (!clock) {
    return 0;
  }
  const base = Number(clock.position) || 0;
  let elapsed = clock.playing && Number.isFinite(clock.at) ? Math.max(0, (now - clock.at) / 1000) : 0;
  if (Number.isFinite(clock.maxAhead)) {
    elapsed = Math.min(elapsed, Math.max(0, clock.maxAhead));
  }
  const duration = Number(clock.duration) || 0;
  return duration > 0 ? Math.min(base + elapsed, duration) : base + elapsed;
}
