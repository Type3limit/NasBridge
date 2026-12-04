// Numbers, times, pictures and the login QR code for the TV page (TVPage.jsx).

// Play counts as Bilibili writes them: 9876, 1.2万, 3.4亿.
export function formatCount(value) {
  const count = Math.max(0, Math.floor(Number(value) || 0));
  const short = (amount, unit) => `${amount.toFixed(1).replace(/\.0$/, "")}${unit}`;
  if (count >= 1e8) {
    return short(count / 1e8, "亿");
  }
  if (count >= 1e4) {
    return short(count / 1e4, "万");
  }
  return String(count);
}

// 146 → "2:26", 3723 → "1:02:03".
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const pad = value => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

// When a video went up (pubdate in seconds): "5分钟前", "3小时前", "昨天", "4-18", "2024-4-18".
export function formatAge(pubdate, now = Date.now()) {
  const at = Number(pubdate) * 1000;
  if (!at) {
    return "";
  }
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) {
    return "刚刚";
  }
  if (minutes < 60) {
    return `${minutes}分钟前`;
  }
  if (minutes < 24 * 60) {
    return `${Math.floor(minutes / 60)}小时前`;
  }
  if (minutes < 48 * 60) {
    return "昨天";
  }
  const date = new Date(at);
  const day = `${date.getMonth() + 1}-${date.getDate()}`;
  return date.getFullYear() === new Date(now).getFullYear() ? day : `${date.getFullYear()}-${day}`;
}

// Bilibili's picture service scales and crops on request: the size a card shows, as webp.
export function sizedImage(url, width, height) {
  if (!url) {
    return "";
  }
  return url.includes("@") ? url : `${url}@${width}w_${height}h_1c.webp`;
}

// The next page of the feed after the ones shown, without the videos already there.
export function mergeFeed(shown, incoming) {
  const seen = new Set(shown.map(item => item.bvid));
  return [...shown, ...incoming.filter(item => !seen.has(item.bvid) && seen.add(item.bvid))];
}

// A QR code's dark modules (rows of booleans) as one SVG path, a subpath per run along a row.
export function qrPath(rows) {
  let path = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (!row[x]) {
        continue;
      }
      let run = 1;
      while (row[x + run]) {
        run += 1;
      }
      path += `M${x} ${y}h${run}v1h-${run}z`;
      x += run - 1;
    }
  });
  return path;
}
