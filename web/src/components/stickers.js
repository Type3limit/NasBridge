// Sticker packs for the chat room. The app ships only a pack's index (ids and
// captions); the pictures stay on the pack's own site and load from there.
// A sent sticker is a message card of type "sticker" that points at its
// picture: the server keeps such a card as it is, and a page from before
// stickers shows it as an ordinary card with the picture.

const STICKER_ID = /^[A-Za-z0-9_-]{1,40}$/;

export const STICKER_PACKS = [
  {
    id: "deepseek-chan",
    name: "DeepSeek娘",
    // The tab's face: the pack's own pouting close-up.
    cover: "3404",
    credit: "deepseek-chan-meme-pack",
    creditUrl: "https://github.com/the-beating-light-of-the-nail/deepseek-chan-meme-pack",
    imageUrl: (id) => `https://img.aigengtu.com/0_preview/meme/${id}.webp`,
    imagePattern: /^https:\/\/img\.aigengtu\.com\/0_preview\/meme\/[A-Za-z0-9_-]{1,40}\.webp$/,
    load: () => import("./stickers/deepseek-chan.json").then((module) => module.default)
  }
];

// Quick filters over the captions, for the usual replies.
export const STICKER_MOODS = [
  { key: "laugh", label: "哈哈", match: /笑|哈哈|乐子|开心|嘻|嘿嘿|得意|坏笑/ },
  { key: "cry", label: "哭哭", match: /哭|泪|呜|委屈|难过|伤心|心碎|瘪嘴/ },
  { key: "angry", label: "生气", match: /气鼓鼓|生气|气呼呼|气急|怒|炸毛|火大|暴躁|跪下|凶/ },
  { key: "what", label: "疑惑", match: /疑惑|问号|不解|发问|懵|啥|huh|\?|？/i },
  { key: "shock", label: "震惊", match: /震惊|吃惊|惊讶|吓|呆住|傻眼|愣住|！！|!!/ },
  { key: "lazy", label: "摆烂", match: /摆烂|躺平|摸鱼|宕机|死掉|装死|累|划水|罢工|发呆/ },
  { key: "shy", label: "害羞", match: /羞|脸红|娇|怯/ },
  { key: "food", label: "干饭", match: /饭|吃|饿|馋|零食|奶茶|薯条|红烧肉/ },
  { key: "sleep", label: "晚安", match: /晚安|睡|困|早安|早上好|起床/ },
  { key: "ok", label: "好的", match: /好的|收到|OK|了解|明白|点赞|认可|夸|拇指|厉害|好模型/i },
  { key: "cheer", label: "加油", match: /加油|冲|干劲|元气|努力|奋斗|期待/ },
  { key: "work", label: "打工", match: /加班|上班|打工|工作|干活|老板|需求|开会|周五|下班|工位/ },
  { key: "love", label: "比心", match: /谢|比心|爱你|贴贴|抱抱|喜欢|么么/ }
];

// The pack's index (groups and [id, caption, group, tags?] rows) as stickers.
export function unpackStickerPack(pack, data) {
  const groups = Array.isArray(data?.groups) ? data.groups : [];
  const rows = Array.isArray(data?.items) ? data.items : [];
  const stickers = [];
  for (const row of rows) {
    if (!Array.isArray(row) || !STICKER_ID.test(String(row[0] ?? ""))) {
      continue;
    }
    const [id, caption = "", group = 0, tags = ""] = row;
    const groupName = String(groups[group] || pack.name);
    stickers.push({
      id: String(id),
      title: String(caption || groupName),
      group: groupName,
      text: `${caption} ${tags} ${groupName}`.toLowerCase()
    });
  }
  return stickers;
}

// Every word of the search must be in the caption; a mood narrows it further.
export function filterStickers(stickers, { query = "", mood = null } = {}) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  return stickers.filter((sticker) => words.every((word) => sticker.text.includes(word)) && (!mood || mood.match.test(sticker.text)));
}

export function stickerCard(pack, sticker) {
  return {
    type: "sticker",
    status: "info",
    title: sticker.title,
    imageUrl: pack.imageUrl(sticker.id),
    imageFit: "contain",
    imageAlt: sticker.title,
    sourceLabel: `${pack.name}表情包`
  };
}

// A sticker card whose picture is one of a known pack's; any other card with
// type "sticker" is not shown as a sticker.
export function isStickerCard(card) {
  if (card?.type !== "sticker") {
    return false;
  }
  const url = String(card.imageUrl || "");
  return STICKER_PACKS.some((pack) => pack.imagePattern.test(url));
}

export function stickerLabel(card) {
  const title = String(card?.title || "").trim();
  return title ? `[表情] ${title}` : "[表情]";
}
