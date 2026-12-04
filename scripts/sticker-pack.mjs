// Builds the chat's DeepSeek娘 sticker index from the pack site's gallery index.
//
//   curl -o gallery-index.json https://aigengtu.com/gallery-index.json
//   node scripts/sticker-pack.mjs gallery-index.json
//
// Writes web/src/components/stickers/deepseek-chan.json: only ids, captions and
// the character, never the pictures, which stay on the pack's site
// (https://github.com/the-beating-light-of-the-nail/deepseek-chan-meme-pack,
// free for personal chat; the art belongs to its artists). Only the meme
// pictures (type 梗图) are kept; full-body art, comics and character sheets
// do not read as stickers. Fan service and name-calling are left out.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PREVIEW = /^https:\/\/img\.aigengtu\.com\/0_preview\/meme\/([A-Za-z0-9_-]{1,40})\.webp$/;
const LEFT_OUT = /性关系|涩|色色|裸|玉足|足控|丝袜|内衣|内裤|胸|黄油|小黄|本子|湿透|舔|骚|诱惑|妩媚|擦边|泳装|屁股|大腿|R18|NSFW|lewd|NovelAI|你妈|妈的|尼玛|傻逼|煞笔/i;
// The character a caption starts with, which the pack's own grouping already says.
const SPEAKER = /^(?:DeepSeek(?:女仆)?(?:鲸娘|娘|梗图)?|蓝色大肥鱼|大肥鱼|鲸鱼娘|鲸娘|Z娘|Claude娘|GPT娘|Gemini娘|Kimi娘|Grok娘|智谱清言娘|通义千问娘|豆大妈)\s*[:：·]?\s*/i;

function caption(name) {
  const quoted = name.match(/『([^』]+)』\s*(.*)$/);
  if (quoted) {
    const tags = quoted[2].replace(/表情包|表情|梗图|梗$/g, "").trim();
    return { title: quoted[1].trim(), tags };
  }
  return { title: name.replace(SPEAKER, "").replace(/表情包$/, "").trim() || name, tags: "" };
}

const source = process.argv[2];
if (!source) {
  console.error("usage: node scripts/sticker-pack.mjs <gallery-index.json>");
  process.exit(1);
}
const gallery = JSON.parse(readFileSync(source, "utf8")).gallery || {};
const groups = [];
const items = [];
let leftOut = 0;
for (const [group, entry] of Object.entries(gallery)) {
  for (const image of entry.images || []) {
    const id = String(image.preview || "").match(PREVIEW)?.[1];
    const name = String(image.name || "").trim();
    if (!id || image.type !== "梗图" || !name) {
      continue;
    }
    if (LEFT_OUT.test(name) || LEFT_OUT.test(String(image.alt || ""))) {
      leftOut += 1;
      continue;
    }
    let { title, tags } = caption(name);
    // Some carry only a file number or hash for a name.
    if (/^(?:[0-9a-f]{16,}|\d{6,})$/i.test(title)) {
      title = "";
    }
    if (!groups.includes(group)) {
      groups.push(group);
    }
    const row = [id, title, groups.indexOf(group)];
    if (tags) {
      row.push(tags);
    }
    items.push(row);
  }
}
// The pack's oldest pictures, its best-known stickers, come first.
items.sort((left, right) => (parseInt(left[0], 10) || 0) - (parseInt(right[0], 10) || 0));
const out = resolve(dirname(fileURLToPath(import.meta.url)), "../web/src/components/stickers/deepseek-chan.json");
writeFileSync(out, `${JSON.stringify({ groups, items })}\n`);
console.log(`${items.length} stickers in ${groups.length} groups (${leftOut} left out) -> ${out}`);
