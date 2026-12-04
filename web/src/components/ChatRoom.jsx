import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, Button, Caption1, Spinner, Subtitle1, Text } from "@fluentui/react-components";
import { ArrowClockwiseRegular, ArrowUploadRegular, CopyRegular, DismissRegular, DocumentRegular, FolderOpenRegular, ImageRegular, MusicNote2Regular, SendRegular, VideoRegular } from "@fluentui/react-icons";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import AvatarFace from "./AvatarFace";
import { useResolvedP2PAssetUrl } from "./p2pAsset";
import { InlineVideoPlayer } from "./VideoViewportSurface";
import { apiRequest, toWsUrl } from "../api";
import { EquipmentVisual } from "../ui/OperationsDisplay";
import { AiOrb } from "../fx/Glyphs";
import { AgentStatus } from "./AgentStatus";
import { buildAttachmentFileIndex, resolveAttachmentNode } from "./chatAttachments.js";
import ChatEmojiPanel from "./ChatEmojiPanel";
import { STICKER_PACKS, isStickerCard, stickerCard, stickerLabel } from "./stickers.js";

const CHAT_ROOM_DIR_NAME = ".nas-chat-room";
const CHAT_HISTORY_PREFIX = `${CHAT_ROOM_DIR_NAME}/history`;
const CHAT_ASSET_PREFIX = `${CHAT_ROOM_DIR_NAME}/attachments`;
const CHAT_REALTIME_LIMIT_BYTES = 100 * 1024;
const CHAT_HISTORY_LOOKBACK_DAYS = 365;
const CHAT_MAX_QUEUED_ATTACHMENTS = 6;
const CHAT_COMPACT_WINDOW_MS = 5 * 60 * 1000;
const CHAT_LARGE_MEDIA_THRESHOLD_BYTES = 10 * 1024 * 1024;
const CHAT_CUSTOM_EMOJI_STORAGE_KEY = "nas-chat-custom-emojis";
const CHAT_RECENT_EMOJI_STORAGE_KEY = "nas-chat-recent-emojis";
const CHAT_CUSTOM_EMOJI_MAX_ITEMS = 24;
const CHAT_CUSTOM_EMOJI_MAX_BYTES = 350 * 1024;
const CHAT_RECENT_STICKER_STORAGE_KEY = "nas-chat-recent-stickers";
const CHAT_RECENT_STICKER_MAX_ITEMS = 24;
const CHAT_PICKER_TAB_STORAGE_KEY = "nas-chat-picker-tab";
const EMOJI_CATEGORIES = {
  recent: { label: "最近使用", emojis: [] },
  smileys: { label: "表情", emojis: ["😀", "😁", "😂", "🤣", "😆", "😅", "🙂", "😉", "😊", "🥰", "😍", "😘", "😋", "😜", "🤪", "😎", "🤩", "🥳", "😏", "😌", "🤭", "🤫", "🤔", "🫠", "🥹", "🥲", "🥺", "😭", "😢", "😤", "😡", "🤯", "😱", "😳", "😮", "😬", "🙄", "😒", "😑", "😴", "🥱", "🤤", "😇", "🤗", "🤓", "🤡", "🙃", "😶"] },
  gestures: { label: "手势", emojis: ["👍", "👎", "👏", "🙏", "💪", "👀", "🙌", "👌", "✌️", "🤝", "👋", "☝️", "🤟", "🫶", "✊", "👊", "🤞", "🫡", "🖐️", "🤙", "🫰", "🤌", "👉", "👈"] },
  hearts: { label: "氛围", emojis: ["🎉", "🔥", "❤️", "💔", "💕", "💯", "✨", "🌟", "🎵", "🎯", "✅", "❌", "⚡", "💡", "🎁", "🚀", "☕", "🧋", "🍻", "🍉", "🍜", "🎂", "🌈", "💤", "💢", "💦", "📌", "🐳", "🐱", "🐶"] }
};
const EMOJI_CATEGORY_ORDER = ["recent", "smileys", "gestures", "hearts"];

function parseChatBotInvocation(text = "") {
  const raw = String(text || "").trim();
  if (!raw) {
    return null;
  }
  const mentionMatch = raw.match(/(?:^|\s)@\s*(?<alias>ai|assistant|bili|bilibili|dl|torrent|下载)(?=\s|$)/i);
  if (!mentionMatch?.groups?.alias) {
    return null;
  }
  const alias = String(mentionMatch.groups.alias || "").toLowerCase();
  const afterMention = raw.slice(mentionMatch.index + mentionMatch[0].length).trim();

  // ── torrent / dl / 下载 bot ──
  if (alias === "dl" || alias === "torrent" || alias === "下载") {
    const source = afterMention.match(/magnet:\?[^\s]*/i)?.[0]
      || afterMention.match(/https?:\/\/\S+/i)?.[0]
      || "";
    return {
      botId: "torrent.downloader",
      mention: mentionMatch[0].trim(),
      source,
      supported: Boolean(source),
      rawText: raw,
      parsedArgs: { source }
    };
  }

  if (alias === "ai" || alias === "assistant") {
    return {
      botId: "ai.chat",
      mention: mentionMatch[0].trim(),
      rawText: raw,
      supported: true,
      parsedArgs: {
        prompt: afterMention
      }
    };
  }
  const commandToken = String(afterMention.split(/\s+/)[0] || "").trim().replace(/^\//, "").toLowerCase();
  const action = new Map([
    ["login", "login"],
    ["登录", "login"],
    ["status", "status"],
    ["状态", "status"],
    ["logout", "logout"],
    ["退出", "logout"],
    ["relogin", "relogin"],
    ["重新登录", "relogin"]
  ]).get(commandToken);
  if (action) {
    return {
      botId: "bilibili.downloader",
      mention: mentionMatch[0].trim(),
      source: "",
      supported: true,
      rawText: raw,
      parsedArgs: {
        action
      }
    };
  }
  const sourceMatch = afterMention.match(/https?:\/\/\S+|\bBV[0-9A-Za-z]+\b/i);
  const source = String(sourceMatch?.[0] || "").trim();
  const supported = !source
    ? false
    : /^BV[0-9A-Za-z]+$/i.test(source)
      ? true
      : (() => {
          try {
            const url = new URL(source);
            const hostname = String(url.hostname || "").toLowerCase();
            return hostname === "b23.tv" || hostname === "www.bilibili.com" || hostname === "bilibili.com" || hostname.endsWith(".bilibili.com");
          } catch {
            return false;
          }
        })();
  return {
    botId: "bilibili.downloader",
    mention: mentionMatch[0].trim(),
    source,
    supported,
    rawText: raw,
    parsedArgs: {
      source
    }
  };
}

function getBotExampleCommands(bot) {
  const botId = String(bot?.botId || "").trim();
  if (botId === "ai.chat") {
    return [
      "@ai /new 工作会话",
      "@ai /sessions",
      "@ai /rename #123 新名字",
      "@ai /delete #123",
      "@ai #123 继续刚才的话题",
      "@ai /search 今天的 AI 新闻",
      "@ai /search --site=github react compiler",
      "@ai /models",
      "@ai /models tool-calls",
      "@ai /models vision",
      "@ai /model use 3",
      "@ai 总结最近聊天",
      "@ai 看图",
      "@ai /model set gpt-4.1",
      "@ai /model gpt-4.1 解释这段聊天",
      "@ai @bili BV1xx...",
      "@ai @music 点歌 晴天",
      "@ai 帮我下载权力的游戏第一季",
      "@ai 下载逃避可耻却有用全集",
      "@ai 下载绝命毒师第三季第1到5集"
    ];
  }
  if (botId === "music.control") {
    return [
      "@music 状态",
      "@music 搜歌 夜曲",
      "@music 选第 2 首",
      "@music 点歌 晴天",
      "@music 暂停",
      "@music 下一曲",
      "@music /source qq"
    ];
  }
  if (botId === "bilibili.downloader") {
    return [
      "@bili login",
      "@bili status",
      "@bili logout",
      "@bili BV1xx...",
      "@bili https://www.bilibili.com/video/BV1xx...",
      "@bili https://www.bilibili.com/video/BV1xx... p=2",
      "@bili https://www.bilibili.com/video/BV1xx... p=2 quality=720p"
    ];
  }
  if (botId === "torrent.downloader") {
    return [
      "@dl magnet:?xt=urn:btih:...",
      "@dl https://example.com/file.torrent",
      "@dl magnet:?xt=urn:btih:... folder=movies"
    ];
  }
  const alias = Array.isArray(bot?.aliases) && bot.aliases.length ? bot.aliases[0] : botId;
  return [`@${alias} `];
}

function getLocalizedBotMeta(bot = {}) {
  const botId = String(bot?.botId || "").trim();
  if (botId === "ai.chat") {
    return {
      displayName: "AI 助手",
      description: "结合聊天上下文回答问题、总结内容、看图分析，并可委派给其他助手。"
    };
  }
  if (botId === "music.control") {
    return {
      displayName: "音乐助手",
      description: "控制网页上的全局音乐播放器，支持搜歌、点歌、切歌、暂停和查看队列。"
    };
  }
  if (botId === "bilibili.downloader") {
    return {
      displayName: "Bilibili 下载助手",
      description: "根据 BV 号或视频链接下载 Bilibili 视频，并导入本地资源库。"
    };
  }
  if (botId === "torrent.downloader") {
    return {
      displayName: "磁力下载助手",
      description: "通过 webtorrent 下载磁力链接（magnet:?）及 .torrent 文件，自动入库。无需外部工具。"
    };
  }
  return {
    displayName: String(bot?.displayName || bot?.botId || "助手").trim(),
    description: String(bot?.description || bot?.botId || "").trim()
  };
}

function buildBotMentionCandidates(botCatalog = []) {
  return (botCatalog || []).map((bot) => {
    const localized = getLocalizedBotMeta(bot);
    const aliases = (Array.isArray(bot?.aliases) && bot.aliases.length
      ? bot.aliases
      : [String(bot?.botId || "").split(".")[0] || String(bot?.botId || "")])
      .map((item) => String(item || "").trim().replace(/^@+/, "").toLowerCase())
      .filter(Boolean);
    const primaryAlias = aliases[0] || String(bot?.botId || "").trim().toLowerCase();
    return {
      key: String(bot?.botId || primaryAlias),
      alias: primaryAlias,
      aliases,
      botId: String(bot?.botId || "").trim(),
      displayName: localized.displayName,
      description: localized.description,
      kind: String(bot?.kind || "task").trim()
    };
  }).sort((left, right) => left.alias.localeCompare(right.alias, "zh-CN"));
}

function getBotMentionContext(text = "", cursor = 0) {
  const source = String(text || "");
  const safeCursor = Math.max(0, Math.min(Number(cursor || 0), source.length));
  const prefix = source.slice(0, safeCursor);
  const match = prefix.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) {
    return null;
  }
  return {
    query: String(match[1] || "").toLowerCase(),
    start: match.index + match[0].lastIndexOf("@"),
    end: safeCursor
  };
}

function MarkdownBlock({ text, className = "" }) {
  const value = String(text || "").trim();
  if (!value) {
    return null;
  }
  return (
    <div className={className}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
    </div>
  );
}

function sanitizePathSegment(value = "") {
  return String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "asset";
}

function formatBytes(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(1)} GB`;
}

function formatRelativeTime(value) {
  if (!value) return "刚刚";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return "刚刚";
  const diff = Date.now() - ts;
  if (diff < 10_000) return "刚刚";
  if (diff < 60_000) return `${Math.floor(diff / 1000)}秒前`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时前`;
  return `${Math.floor(diff / 86_400_000)}天前`;
}

function formatElapsedTime(value, now = Date.now()) {
  if (!value) return "刚刚";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return "刚刚";
  const diff = Math.max(0, now - ts);
  if (diff < 10_000) return "刚刚";
  if (diff < 60_000) return `${Math.floor(diff / 1000)}秒`;
  if (diff < 3_600_000) {
    const minutes = Math.floor(diff / 60_000);
    const seconds = Math.floor((diff % 60_000) / 1000);
    return seconds > 0 ? `${minutes}分${seconds}秒` : `${minutes}分钟`;
  }
  if (diff < 86_400_000) {
    const hours = Math.floor(diff / 3_600_000);
    const minutes = Math.floor((diff % 3_600_000) / 60_000);
    return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  }
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  return hours > 0 ? `${days}天${hours}小时` : `${days}天`;
}

function formatClockTime(value) {
  if (!value) return "--:--";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return "--:--";
  const date = new Date(ts);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function getDayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDayKey(dayKey) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ""));
  if (!matched) {
    return null;
  }
  return new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]));
}

function shiftDayKey(dayKey, offsetDays) {
  const date = parseDayKey(dayKey);
  if (!date) {
    return "";
  }
  date.setDate(date.getDate() + offsetDays);
  return getDayKey(date);
}

function getHistoryPath(dayKey) {
  return `${CHAT_HISTORY_PREFIX}/${dayKey}.jsonl`;
}

function buildAttachmentPath(dayKey, userId, fileName, index) {
  return `${CHAT_ASSET_PREFIX}/${dayKey}/${sanitizePathSegment(userId)}/${Date.now()}-${index}-${sanitizePathSegment(fileName)}`;
}

function sanitizeUploadFileName(value, fallbackName = "") {
  const cleaned = String(value || "")
    .trim()
    .replace(/[\\/]+/g, "_")
    .replace(/^\.+$/, "");
  return cleaned || String(fallbackName || "upload.bin");
}

function normalizeFolderPath(value) {
  return (value || "").trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function buildUploadTargetPath(basePath, fileName) {
  const cleanName = sanitizeUploadFileName(fileName, "upload.bin");
  return basePath ? `${basePath}/${cleanName}` : cleanName;
}

function isImageAttachment(attachment) {
  return String(attachment?.mimeType || "").startsWith("image/");
}

function isVideoAttachment(attachment) {
  return String(attachment?.mimeType || "").startsWith("video/");
}

function isSupportedQueuedFile(file) {
  return /^(image|video)\//i.test(String(file?.type || ""));
}

function isLargeChatMediaAttachment(attachment) {
  return (isImageAttachment(attachment) || isVideoAttachment(attachment)) && Number(attachment?.size || 0) >= CHAT_LARGE_MEDIA_THRESHOLD_BYTES;
}

function loadStoredCustomEmojis() {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(CHAT_CUSTOM_EMOJI_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item) => item?.id && item?.dataUrl && item?.mimeType).slice(0, CHAT_CUSTOM_EMOJI_MAX_ITEMS);
  } catch {
    return [];
  }
}

function saveStoredCustomEmojis(items) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(CHAT_CUSTOM_EMOJI_STORAGE_KEY, JSON.stringify(items.slice(0, CHAT_CUSTOM_EMOJI_MAX_ITEMS)));
  } catch {
  }
}

function loadRecentEmojis() {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(CHAT_RECENT_EMOJI_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) {
      return [];
    }
    const allowed = new Set(Object.values(EMOJI_CATEGORIES).flatMap((item) => item.emojis));
    return parsed.filter((item) => allowed.has(item)).slice(0, 18);
  } catch {
    return [];
  }
}

function saveRecentEmojis(items) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(CHAT_RECENT_EMOJI_STORAGE_KEY, JSON.stringify(items.slice(0, 18)));
  } catch {
  }
}

function loadRecentStickers() {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CHAT_RECENT_STICKER_STORAGE_KEY) || "[]");
    const packs = new Set(STICKER_PACKS.map((pack) => pack.id));
    return Array.isArray(parsed)
      ? parsed.filter((item) => packs.has(item?.pack) && /^[A-Za-z0-9_-]{1,40}$/.test(String(item?.id || ""))).slice(0, CHAT_RECENT_STICKER_MAX_ITEMS)
      : [];
  } catch {
    return [];
  }
}

function saveRecentStickers(items) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(CHAT_RECENT_STICKER_STORAGE_KEY, JSON.stringify(items.slice(0, CHAT_RECENT_STICKER_MAX_ITEMS)));
  } catch {
  }
}

// The picker opens on the tab last used: emoji, a sticker pack or the user's own.
function loadPickerTab() {
  if (typeof window === "undefined") {
    return "emoji";
  }
  try {
    const stored = window.localStorage.getItem(CHAT_PICKER_TAB_STORAGE_KEY) || "";
    return stored === "custom" || STICKER_PACKS.some((pack) => pack.id === stored) ? stored : "emoji";
  } catch {
    return "emoji";
  }
}

function savePickerTab(tab) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(CHAT_PICKER_TAB_STORAGE_KEY, tab);
  } catch {
  }
}

// On a phone a sent sticker leaves the keyboard down; with a mouse the cursor
// goes back to the message box.
function hasFinePointer() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("读取表情失败"));
    reader.readAsDataURL(file);
  });
}

async function dataUrlToFile(dataUrl, fileName, mimeType = "image/png") {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return new File([blob], fileName, { type: mimeType || blob.type || "image/png" });
}

function createQueuedAsset(file, seed = "") {
  return {
    id: `${seed || Date.now().toString(36)}-${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
    file,
    previewUrl: URL.createObjectURL(file),
    kind: String(file.type || "").startsWith("video/") ? "video" : "image",
    status: "queued",
    progress: 0,
    error: "",
    uploadedAttachment: null
  };
}

function revokeQueuedAssets(items = []) {
  for (const item of items) {
    if (!item?.previewUrl) {
      continue;
    }
    try {
      URL.revokeObjectURL(item.previewUrl);
    } catch {
    }
  }
}

function normalizeMessage(message) {
  const attachments = Array.isArray(message?.attachments)
    ? message.attachments.map((item) => ({
        id: String(item?.id || `${item?.clientId || ""}:${item?.path || ""}`),
        name: String(item?.name || "附件"),
        mimeType: String(item?.mimeType || "application/octet-stream"),
        size: Math.max(0, Number(item?.size || 0)),
        path: String(item?.path || ""),
        clientId: String(item?.clientId || message?.hostClientId || ""),
        kind: String(item?.kind || "file")
      })).filter((item) => item.path && item.clientId)
    : [];
  return {
    id: String(message?.id || ""),
    text: String(message?.text || ""),
    createdAt: String(message?.createdAt || new Date().toISOString()),
    dayKey: String(message?.dayKey || getDayKey(new Date(message?.createdAt || Date.now()))),
    historyPath: String(message?.historyPath || getHistoryPath(getDayKey(new Date(message?.createdAt || Date.now())))),
    hostClientId: String(message?.hostClientId || ""),
    replyToMessageId: String(message?.replyToMessageId || ""),
    attachments,
    card: message?.card && typeof message.card === "object"
      ? {
          type: String(message.card.type || ""),
          status: String(message.card.status || ""),
          title: String(message.card.title || ""),
          subtitle: String(message.card.subtitle || ""),
          body: String(message.card.body || ""),
          badges: Array.isArray(message.card.badges)
            ? message.card.badges.map((badge) => {
                if (typeof badge === "string") {
                  return {
                    label: String(badge || "").trim(),
                    color: "informative",
                    appearance: "tint"
                  };
                }
                return {
                  label: String(badge?.label || "").trim(),
                  color: String(badge?.color || "informative").trim(),
                  appearance: String(badge?.appearance || "tint").trim()
                };
              }).filter((badge) => badge.label)
            : [],
          modelChoices: Array.isArray(message.card.modelChoices)
            ? message.card.modelChoices.map((choice) => ({
                index: Math.max(0, Number(choice?.index || 0)),
                label: String(choice?.label || "").trim(),
                command: String(choice?.command || "").trim(),
                provider: String(choice?.provider || "").trim(),
                modelId: String(choice?.modelId || "").trim(),
                title: String(choice?.title || "").trim(),
                isTextDefault: choice?.isTextDefault === true,
                isVisionDefault: choice?.isVisionDefault === true
              })).filter((choice) => choice.label && choice.command)
            : [],
          progress: Number.isFinite(message.card.progress) ? Math.max(0, Math.min(100, Number(message.card.progress))) : null,
          imageUrl: String(message.card.imageUrl || ""),
          imageFit: String(message.card.imageFit || "cover"),
          imageAlt: String(message.card.imageAlt || ""),
          mediaAttachmentId: String(message.card.mediaAttachmentId || ""),
          sourceLabel: String(message.card.sourceLabel || ""),
          sourceUrl: String(message.card.sourceUrl || ""),
          graphState: message.card.graphState && typeof message.card.graphState === "object"
            ? message.card.graphState
            : null,
          actions: Array.isArray(message.card.actions)
            ? message.card.actions.map((action) => ({
                type: String(action?.type || ""),
                label: String(action?.label || ""),
                rawText: String(action?.rawText || ""),
                botId: String(action?.botId || ""),
                url: String(action?.url || ""),
                jobId: String(action?.jobId || ""),
                hostClientId: String(action?.hostClientId || ""),
                attachmentId: String(action?.attachmentId || ""),
                parsedArgs: action?.parsedArgs && typeof action.parsedArgs === "object"
                  ? action.parsedArgs
                  : null
              })).filter((action) => action.type && action.label)
            : []
        }
      : null,
    bot: message?.bot && typeof message.bot === "object"
      ? {
          botId: String(message.bot.botId || ""),
          jobId: String(message.bot.jobId || "")
        }
      : null,
    author: {
      id: String(message?.author?.id || ""),
      displayName: String(message?.author?.displayName || "匿名用户"),
      avatarUrl: String(message?.author?.avatarUrl || ""),
      avatarClientId: String(message?.author?.avatarClientId || ""),
      avatarPath: String(message?.author?.avatarPath || ""),
      avatarFileId: String(message?.author?.avatarFileId || "")
    }
  };
}

function toChoiceToken(value = "") {
  const normalized = String(value || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "unknown";
}

function getModelChoiceProviderLabel(provider = "") {
  const normalized = toChoiceToken(provider);
  if (normalized === "copilot") {
    return "GitHub Copilot";
  }
  if (normalized === "xunfei" || normalized === "xfyun") {
    return "讯飞Maas";
  }
  if (normalized === "ark") {
    return "Ark";
  }
  if (normalized === "openai") {
    return "OpenAI Compatible";
  }
  return String(provider || "未标记 provider").trim() || "未标记 provider";
}

function groupModelChoicesByProvider(choices = []) {
  const groups = [];
  const groupMap = new Map();
  for (const choice of Array.isArray(choices) ? choices : []) {
    const key = toChoiceToken(choice?.provider || "");
    if (!groupMap.has(key)) {
      const group = {
        key,
        label: getModelChoiceProviderLabel(choice?.provider || ""),
        choices: [],
        hasTextDefault: false,
        hasVisionDefault: false
      };
      groups.push(group);
      groupMap.set(key, group);
    }
    const targetGroup = groupMap.get(key);
    targetGroup.choices.push(choice);
    if (choice?.isTextDefault) {
      targetGroup.hasTextDefault = true;
    }
    if (choice?.isVisionDefault) {
      targetGroup.hasVisionDefault = true;
    }
  }
  return groups;
}

function safeStringifyCompact(value, maxLength = 360) {
  try {
    const text = JSON.stringify(value ?? null);
    return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
  } catch {
    return "";
  }
}

function formatBotStatusText(status = "", phase = "") {
  const normalized = String(status || "").trim();
  if (normalized === "queued") return "排队中";
  if (normalized === "running") return "运行中";
  if (normalized === "succeeded" && phase === "awaiting-input") return "等待操作";
  if (normalized === "succeeded") return "已完成";
  if (normalized === "failed") return "失败";
  if (normalized === "cancelled") return "已取消";
  return normalized || "未知";
}

function formatBotJobSummary(job = null, childJobs = []) {
  if (!job || typeof job !== "object") {
    return "";
  }
  const lines = [
    `botId: ${String(job.botId || "unknown")}`,
    `jobId: ${String(job.jobId || "")}`,
    `status: ${formatBotStatusText(job.status, job.phase)}${job.phase ? ` · ${job.phase}` : ""}`
  ];
  if (job.progress?.label) {
    lines.push(`progress: ${job.progress.label}${Number.isFinite(job.progress.percent) ? ` (${Math.round(job.progress.percent)}%)` : ""}`);
  }
  if (job.error?.message) {
    lines.push(`error: ${job.error.message}`);
  }
  if (Array.isArray(childJobs) && childJobs.length) {
    lines.push(`childJobs: ${childJobs.length}`);
  }
  if (job.result?.artifactTypes?.length) {
    lines.push(`artifacts: ${job.result.artifactTypes.join(", ")}`);
  }
  return lines.join("\n");
}

function formatAgentTraceEvent(event = {}, index = 0) {
  const kind = String(event?.kind || "event").trim();
  const status = String(event?.status || event?.event || "").trim();
  const phase = String(event?.phase || event?.node || event?.tool || "").trim();
  const round = Number.isFinite(event?.round) && Number(event.round) > 0 ? ` r${event.round}` : "";
  const outputPreview = String(event?.outputPreview || (typeof event?.detail === "string" ? event.detail : "") || "").trim();
  const inputPreview = event?.input && typeof event.input === "object" ? safeStringifyCompact(event.input, 240) : "";
  const detailPreview = event?.detail && typeof event.detail === "object" ? safeStringifyCompact(event.detail, 240) : "";
  return [
    `${String(index + 1).padStart(2, "0")}. [${kind}${round}] ${phase || "-"}${status ? ` · ${status}` : ""}`,
    inputPreview ? `    input: ${inputPreview}` : "",
    detailPreview ? `    detail: ${detailPreview}` : "",
    outputPreview ? `    output: ${outputPreview}` : ""
  ].filter(Boolean).join("\n");
}

function formatAgentTraceText(agentTrace = null) {
  if (!agentTrace || typeof agentTrace !== "object" || agentTrace.missing === true) {
    return "";
  }
  const lines = [];
  const snapshot = agentTrace.snapshot && typeof agentTrace.snapshot === "object" ? agentTrace.snapshot : null;
  lines.push(`traceJobId: ${String(agentTrace.jobId || snapshot?.jobId || "")}`);
  if (agentTrace.pendingConfirmation && typeof agentTrace.pendingConfirmation === "object") {
    const pending = agentTrace.pendingConfirmation;
    lines.push(`pendingConfirmation: ${String(pending.tool || pending.confirmation?.operation || "tool").trim()}`);
    if (pending.confirmation?.reason) {
      lines.push(`confirmReason: ${String(pending.confirmation.reason).trim()}`);
    }
  }
  if (snapshot) {
    lines.push(`snapshot: ${String(snapshot.status || "unknown")}${snapshot.route ? ` · ${snapshot.route}` : ""}`);
    if (snapshot.traceSummary?.lastNode) {
      lines.push(`lastNode: ${snapshot.traceSummary.lastNode}${snapshot.traceSummary.lastStatus ? ` · ${snapshot.traceSummary.lastStatus}` : ""}`);
    }
    if (snapshot.error?.message) {
      lines.push(`error: ${snapshot.error.message}`);
    }
  }
  const events = Array.isArray(agentTrace.events) ? agentTrace.events : [];
  if (events.length) {
    lines.push("", "events:");
    lines.push(...events.map((event, index) => formatAgentTraceEvent(event, index)));
  }
  return lines.join("\n").trim();
}

function formatPendingConfirmationText(pendingConfirmation = null) {
  if (!pendingConfirmation || typeof pendingConfirmation !== "object") {
    return "";
  }
  const confirmation = pendingConfirmation.confirmation && typeof pendingConfirmation.confirmation === "object"
    ? pendingConfirmation.confirmation
    : {};
  const impact = confirmation.impact && typeof confirmation.impact === "object" ? confirmation.impact : {};
  const lines = [
    `tool: ${String(pendingConfirmation.tool || confirmation.operation || "unknown").trim()}`,
    confirmation.riskLevel ? `risk: ${confirmation.riskLevel}` : "",
    confirmation.reason ? `reason: ${confirmation.reason}` : "",
    Number.isFinite(Number(impact.targetFileCount)) ? `targetFiles: ${Number(impact.targetFileCount)}` : "",
    Array.isArray(impact.changedFields) && impact.changedFields.length ? `changedFields: ${impact.changedFields.join(", ")}` : "",
    confirmation.recoverability ? `recoverability: ${confirmation.recoverability}` : "",
    confirmation.estimatedDuration ? `estimatedDuration: ${confirmation.estimatedDuration}` : ""
  ].filter(Boolean);
  const confirmInput = pendingConfirmation.confirmInput && typeof pendingConfirmation.confirmInput === "object"
    ? safeStringifyCompact(pendingConfirmation.confirmInput, 1200)
    : "";
  if (confirmInput) {
    lines.push("", "confirmInput:", confirmInput);
  }
  return lines.join("\n");
}
function getMessageTimestamp(message) {
  return Date.parse(message?.createdAt || "") || 0;
}

function getMessageKindRank(message) {
  return message?.bot?.botId || String(message?.author?.id || "").startsWith("bot:") ? 1 : 0;
}

function sortReplyMessagesAfterParents(messages = []) {
  const ordered = [...messages];
  for (let pass = 0; pass < ordered.length; pass += 1) {
    let moved = false;
    const positions = new Map(ordered.map((message, index) => [message.id, index]));
    for (let index = 0; index < ordered.length; index += 1) {
      const message = ordered[index];
      const parentId = String(message?.replyToMessageId || "");
      if (!parentId || parentId === message.id) {
        continue;
      }
      const parentIndex = positions.get(parentId);
      if (parentIndex === undefined || parentIndex < index) {
        continue;
      }
      const [reply] = ordered.splice(index, 1);
      ordered.splice(parentIndex, 0, reply);
      moved = true;
      break;
    }
    if (!moved) {
      break;
    }
  }
  return ordered;
}

function mergeMessages(existing, incoming) {
  const map = new Map();
  for (const item of existing || []) {
    if (item?.id) {
      map.set(item.id, normalizeMessage(item));
    }
  }
  for (const item of incoming || []) {
    if (item?.id) {
      map.set(item.id, normalizeMessage(item));
    }
  }
  const sorted = [...map.values()].sort((left, right) => {
    const timeDiff = getMessageTimestamp(left) - getMessageTimestamp(right);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    const kindDiff = getMessageKindRank(left) - getMessageKindRank(right);
    if (kindDiff !== 0) {
      return kindDiff;
    }
    return String(left.id || "").localeCompare(String(right.id || ""));
  });
  return sortReplyMessagesAfterParents(sorted);
}

function parseHistoryText(text) {
  if (!text) {
    return [];
  }
  const items = [];
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        items.push(normalizeMessage(parsed));
      }
    } catch {
    }
  }
  return items;
}

function isMissingHistoryError(error) {
  const text = String(error?.message || error || "");
  return /enoent|not found|no such file/i.test(text);
}

function describeDay(dayKey) {
  const today = getDayKey();
  if (dayKey === today) {
    return "今天";
  }
  const yesterday = shiftDayKey(today, -1);
  if (dayKey === yesterday) {
    return "昨天";
  }
  return dayKey;
}

function canLoadOlder(dayKey) {
  const date = parseDayKey(dayKey);
  if (!date) {
    return false;
  }
  const diffDays = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  return diffDays < CHAT_HISTORY_LOOKBACK_DAYS;
}

// A message of nothing but a few emoji is shown large, without a bubble.
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*\s*){1,6}$/u;
function isEmojiOnly(text) {
  const value = String(text || "").trim();
  return Boolean(value) && EMOJI_ONLY.test(value);
}

// A sticker message: the picture alone, without a bubble; its caption when the
// picture will not load.
function ChatSticker({ card }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return <p className="chatStickerMissing">{stickerLabel(card)}</p>;
  }
  return (
    <img
      className="chatSticker"
      src={card.imageUrl}
      alt={card.title || "表情"}
      title={card.title || ""}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable="false"
      onError={() => setBroken(true)}
    />
  );
}

// A bot job still at work: its bubble carries the running beam.
function isActiveStatusCard(message) {
  return message?.card?.type === "bot-status" && ["queued", "running", "info"].includes(String(message.card.status || ""));
}

function shouldCompactMessage(previous, current) {
  if (!previous || !current) {
    return false;
  }
  if (String(previous.dayKey || "") !== String(current.dayKey || "")) {
    return false;
  }
  if (String(previous.author?.id || "") !== String(current.author?.id || "")) {
    return false;
  }
  const previousTs = Date.parse(previous.createdAt || 0);
  const currentTs = Date.parse(current.createdAt || 0);
  if (!Number.isFinite(previousTs) || !Number.isFinite(currentTs)) {
    return false;
  }
  return currentTs >= previousTs && currentTs - previousTs <= CHAT_COMPACT_WINDOW_MS;
}

function summarizeMessage(message) {
  const text = String(message?.text || "").trim();
  const cardText = isStickerCard(message?.card)
    ? stickerLabel(message.card)
    : [message?.card?.title, message?.card?.body].filter(Boolean).join(" · ");
  const attachmentText = Array.isArray(message?.attachments) && message.attachments.length
    ? `附件: ${message.attachments.map((item) => item.name).join(", ")}`
    : "";
  if (text && attachmentText) {
    return `${text}\n${attachmentText}`;
  }
  return text || cardText || attachmentText || "[空消息]";
}

function buildQuoteBlock(messages = []) {
  return messages.map((message) => {
    const summary = summarizeMessage(message)
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join("\n");
    return `> [${formatClockTime(message.createdAt)}] ${message.author.displayName}\n${summary}`;
  }).join("\n\n");
}

function buildForwardBlock(messages = []) {
  return [
    "转发消息",
    ...messages.map((message) => `- [${formatClockTime(message.createdAt)}] ${message.author.displayName}: ${summarizeMessage(message).replace(/\r?\n/g, " / ")}`)
  ].join("\n");
}

const CHAT_STORAGE_NODE_KEY = "nas_chat_storage_node";
const CHAT_BOT_NODE_KEY = "nas_chat_bot_node";

function readStoredNodeChoice(key) {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function storeNodeChoice(key, value) {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
  }
}

function useAttachmentThumbnail({ attachment, p2p, enabled = true }) {
  const [thumbnailUrl, setThumbnailUrl] = useState("");

  useEffect(() => {
    if (!enabled || !p2p || !attachment?.clientId || !attachment?.path) {
      setThumbnailUrl("");
      return undefined;
    }
    let cancelled = false;
    let objectUrl = "";
    p2p.thumbnailFile(attachment.clientId, attachment.path)
      .then((result) => {
        if (cancelled) {
          return;
        }
        objectUrl = URL.createObjectURL(result.blob);
        setThumbnailUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setThumbnailUrl("");
        }
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
        }
      }
    };
  }, [attachment?.clientId, attachment?.id, attachment?.path, enabled, p2p]);

  return thumbnailUrl;
}

function FilePickerItemThumb({ file, p2p }) {
  const mime = String(file?.mimeType || "");
  const isMedia = mime.startsWith("video/") || mime.startsWith("image/");
  const thumbnailUrl = useAttachmentThumbnail({ attachment: isMedia ? file : null, p2p, enabled: isMedia });
  if (!thumbnailUrl) return null;
  return <img src={thumbnailUrl} alt="" className="chatFilePickerItemThumb" />;
}

function ChatImageAttachmentPreview({ attachment, p2p, onOpenImage, onResolvedPreview }) {
  const largeAsset = isLargeChatMediaAttachment(attachment);
  const resolvedUrl = useResolvedP2PAssetUrl({
    clientId: largeAsset ? "" : attachment.clientId,
    path: largeAsset ? "" : attachment.path,
    fileId: largeAsset ? "" : attachment.id,
    p2p
  });
  const thumbnailUrl = useAttachmentThumbnail({ attachment, p2p, enabled: largeAsset });
  const displayUrl = largeAsset ? thumbnailUrl : resolvedUrl;

  useEffect(() => {
    if (!onResolvedPreview || !attachment?.id || !displayUrl) {
      return;
    }
    onResolvedPreview(attachment.id, displayUrl);
  }, [attachment?.id, displayUrl, onResolvedPreview]);

  return (
    <button
      type="button"
      className={`chatAttachmentTile image${largeAsset ? " deferred" : ""}`}
      onClick={() => {
        if (displayUrl) {
          onOpenImage?.(attachment.id);
        }
      }}
      disabled={!displayUrl}
    >
      {displayUrl ? <img src={displayUrl} alt={attachment.name} /> : <div className="chatAttachmentPlaceholder">载入图片中</div>}
      {largeAsset ? <span className="chatAttachmentHint">缩略图预览，点击查看原图</span> : null}
    </button>
  );
}

function ChatVideoAttachmentPreview({ attachment, p2p, onOpenVideo, onResolvedPreview }) {
  const largeAsset = isLargeChatMediaAttachment(attachment);
  const thumbnailUrl = useAttachmentThumbnail({ attachment, p2p, enabled: true });
  const resolvedUrl = useResolvedP2PAssetUrl({
    clientId: largeAsset ? "" : attachment?.clientId || "",
    path: largeAsset ? "" : attachment?.path || "",
    fileId: largeAsset ? "" : attachment?.id || "",
    p2p
  });

  useEffect(() => {
    if (!onResolvedPreview || !attachment?.id || !thumbnailUrl) {
      return;
    }
    onResolvedPreview(attachment.id, thumbnailUrl);
  }, [attachment?.id, onResolvedPreview, thumbnailUrl]);

  if (!largeAsset && resolvedUrl) {
    return (
      <InlineVideoPlayer
        src={resolvedUrl}
        poster={thumbnailUrl}
        name={attachment?.name || "视频附件"}
        className="chatMessageInlineVideo"
        hint="双击或点完整预览可进入完整播放器"
        onOpenExternal={() => onOpenVideo?.(attachment)}
      />
    );
  }

  return (
    <button type="button" className={`chatAttachmentTile video poster${isLargeChatMediaAttachment(attachment) ? " deferred" : ""}`} onClick={() => onOpenVideo?.(attachment)}>
      {thumbnailUrl ? <img src={thumbnailUrl} alt={attachment.name} /> : <div className="chatAttachmentPlaceholder">生成封面中</div>}
      <span className="chatAttachmentHint">{isLargeChatMediaAttachment(attachment) ? "封面图已缓存，点击加载 HLS" : "点击预览视频"}</span>
    </button>
  );
}

function ChatLightboxImageStage({ attachment, p2p }) {
  const resolvedUrl = useResolvedP2PAssetUrl({
    clientId: attachment?.clientId || "",
    path: attachment?.path || "",
    fileId: attachment?.id || "",
    p2p
  });

  if (!resolvedUrl) {
    return <div className="chatLightboxLoading">正在加载原图...</div>;
  }
  return <img src={resolvedUrl} alt={attachment?.name || "图片预览"} />;
}

function ChatQueuedPreview({ asset }) {
  if (asset.kind === "video") {
    return (
      <InlineVideoPlayer
        src={asset.previewUrl}
        name={asset.file.name}
        className="chatQueuedInlineVideo"
        hint="发送前可直接预览这个视频"
        preload="metadata"
      />
    );
  }
  return <img src={asset.previewUrl} alt={asset.file.name} />;
}

export default function ChatRoom({
  authToken,
  currentUser,
  clients,
  p2p,
  nasFiles,
  setMessage,
  getClientDisplayName,
  openMediaPreview,
  saveChatAttachmentToLibrary
}) {
  const onlineClients = useMemo(
    () => [...(clients || [])].filter((item) => item.status === "online").sort((left, right) => {
      const leftTs = Date.parse(left.createdAt || left.lastHeartbeatAt || 0) || 0;
      const rightTs = Date.parse(right.createdAt || right.lastHeartbeatAt || 0) || 0;
      return leftTs - rightTs || String(left.id || "").localeCompare(String(right.id || ""));
    }),
    [clients]
  );
  const [preferredNodeId, setPreferredNodeId] = useState(() => readStoredNodeChoice(CHAT_STORAGE_NODE_KEY));
  const [preferredBotNodeId, setPreferredBotNodeId] = useState(() => readStoredNodeChoice(CHAT_BOT_NODE_KEY));
  // The chosen node falls back to the oldest online node while it is offline.
  const hostClient = onlineClients.find((item) => item.id === preferredNodeId) || onlineClients[0] || null;
  const hostClientId = hostClient?.id || "";
  const botClientId = onlineClients.some((item) => item.id === preferredBotNodeId) ? preferredBotNodeId : hostClientId;
  const chooseStorageNode = (clientId) => {
    setPreferredNodeId(clientId);
    storeNodeChoice(CHAT_STORAGE_NODE_KEY, clientId);
  };
  const chooseBotNode = (clientId) => {
    setPreferredBotNodeId(clientId);
    storeNodeChoice(CHAT_BOT_NODE_KEY, clientId);
  };
  const todayKey = useMemo(() => getDayKey(), []);
  const [storedMessages, setMessages] = useState([]);
  const onlineNodeKey = onlineClients.map((item) => item.id).join(",");
  const messages = useMemo(() => {
    const onlineIds = new Set(onlineNodeKey ? onlineNodeKey.split(",") : []);
    if (!onlineIds.size) {
      return storedMessages;
    }
    let index = null;
    const context = {
      onlineIds,
      preferredId: hostClientId,
      chatAssetPrefix: CHAT_ASSET_PREFIX,
      fileIndex: () => {
        index = index || buildAttachmentFileIndex(nasFiles || []);
        return index;
      }
    };
    return storedMessages.map((message) => {
      if (!message?.attachments?.length) {
        return message;
      }
      const attachments = message.attachments.map((item) => resolveAttachmentNode(item, context));
      return attachments.some((item, i) => item !== message.attachments[i]) ? { ...message, attachments } : message;
    });
  }, [storedMessages, onlineNodeKey, hostClientId, nasFiles]);
  const [chatConnectionState, setChatConnectionState] = useState(() => (authToken ? "connecting" : "offline"));
  const [loadedDays, setLoadedDays] = useState([]);
  const [nextOlderDayKey, setNextOlderDayKey] = useState(shiftDayKey(todayKey, -1));
  const [hasOlderHistory, setHasOlderHistory] = useState(true);
  const [loadingToday, setLoadingToday] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [queuedFiles, setQueuedFiles] = useState([]);
  const [composerError, setComposerError] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [resolvedImageUrls, setResolvedImageUrls] = useState({});
  const [activeLightboxImageId, setActiveLightboxImageId] = useState("");
  const [contextMenuState, setContextMenuState] = useState(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState([]);
  const [emojiPanelOpen, setEmojiPanelOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState(() => loadPickerTab());
  const [customEmojis, setCustomEmojis] = useState(() => loadStoredCustomEmojis());
  const [recentEmojis, setRecentEmojis] = useState(() => loadRecentEmojis());
  const [recentStickers, setRecentStickers] = useState(() => loadRecentStickers());
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [saveToLibraryDraft, setSaveToLibraryDraft] = useState(null);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [botLogDialog, setBotLogDialog] = useState({
    open: false,
    title: "",
    content: "",
    clientId: "",
    jobId: "",
    summaryText: "",
    traceText: "",
    pendingConfirmation: null,
    childJobs: [],
    loading: false,
    truncated: false,
    error: ""
  });
  const [emojiPopupStyle, setEmojiPopupStyle] = useState({});
  const [contextMenuStyle, setContextMenuStyle] = useState({});
  const [botTooltipOpen, setBotTooltipOpen] = useState(false);
  const [botTooltipStyle, setBotTooltipStyle] = useState({});
  const [botCatalog, setBotCatalog] = useState([]);
  const [loadingBotCatalog, setLoadingBotCatalog] = useState(false);
  const [composerCursor, setComposerCursor] = useState(0);
  const [modelChoiceGroupState, setModelChoiceGroupState] = useState({});
  const [botMentionStyle, setBotMentionStyle] = useState({});
  const [activeBotMentionIndex, setActiveBotMentionIndex] = useState(0);
  const [dismissedBotMentionKey, setDismissedBotMentionKey] = useState("");
  const [statusClock, setStatusClock] = useState(() => Date.now());
  // Messages newer than the newest one the room opened with arrive with a
  // little motion; history and older pages never do.
  const arrivalCutoffRef = useRef(null);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [filePickerQuery, setFilePickerQuery] = useState("");
  const [filePickerStyle, setFilePickerStyle] = useState({});
  const fileInputRef = useRef(null);
  const customEmojiInputRef = useRef(null);
  const composerInputRef = useRef(null);
  const composerInputWrapRef = useRef(null);
  const emojiTriggerRef = useRef(null);
  const emojiPopupRef = useRef(null);
  const botTriggerRef = useRef(null);
  const botTooltipRef = useRef(null);
  const botMentionRef = useRef(null);
  const botTooltipCloseTimerRef = useRef(null);
  const contextMenuRef = useRef(null);
  const filePickerTriggerRef = useRef(null);
  const filePickerRef = useRef(null);
  const listRef = useRef(null);
  const botLogCacheRef = useRef(new Map());
  const queuedFilesRef = useRef([]);
  const scrollRestoreRef = useRef(null);
  const pendingScrollModeRef = useRef("");
  const loadedDaySetRef = useRef(new Set());
  const chatSocketRef = useRef(null);

  // Listen for anime page fill-chat events (torrent bot integration)
  useEffect(() => {
    function handleFillChat(e) {
      const text = String(e?.detail?.text || "").trim();
      if (!text) return;
      setDraft(text);
      requestAnimationFrame(() => composerInputRef.current?.focus());
    }
    window.addEventListener("anime:fill-chat", handleFillChat);
    return () => window.removeEventListener("anime:fill-chat", handleFillChat);
  }, []);

  const todayMessageCount = useMemo(
    () => messages.filter((item) => item.dayKey === todayKey).length,
    [messages, todayKey]
  );
  const botMentionCandidates = useMemo(() => buildBotMentionCandidates(botCatalog), [botCatalog]);
  const botMentionContext = useMemo(() => getBotMentionContext(draft, composerCursor), [draft, composerCursor]);
  const botMentionSuggestions = useMemo(() => {
    if (!botMentionContext || !botClientId) {
      return [];
    }
    const query = botMentionContext.query;
    return botMentionCandidates
      .filter((item) => !query
        || item.alias.includes(query)
        || item.aliases.some((alias) => alias.includes(query))
        || item.displayName.toLowerCase().includes(query)
        || item.botId.toLowerCase().includes(query)
        || item.description.toLowerCase().includes(query))
      .slice(0, 6);
  }, [botMentionCandidates, botMentionContext, botClientId]);
  const botMentionSessionKey = botMentionContext ? `${botMentionContext.start}:${botMentionContext.query}` : "";
  const botMentionOpen = Boolean(botMentionContext && botMentionSuggestions.length && !sending && dismissedBotMentionKey !== botMentionSessionKey);
  const selectedMessageIdSet = useMemo(() => new Set(selectedMessageIds), [selectedMessageIds]);
  const selectedMessages = useMemo(
    () => messages.filter((message) => selectedMessageIdSet.has(message.id)),
    [messages, selectedMessageIdSet]
  );
  const hasActiveBotStatusCard = useMemo(
    () => messages.some((message) => message?.card?.type === "bot-status" && ["queued", "running", "info"].includes(String(message?.card?.status || ""))),
    [messages]
  );
  const filePickerResults = useMemo(() => {
    if (!filePickerOpen || !nasFiles?.length) return [];
    const query = filePickerQuery.trim().toLowerCase();
    const source = query
      ? nasFiles.filter((f) => String(f.name || "").toLowerCase().includes(query))
      : nasFiles;
    return source.slice(0, 50);
  }, [filePickerOpen, nasFiles, filePickerQuery]);

  useEffect(() => {
    queuedFilesRef.current = queuedFiles;
  }, [queuedFiles]);

  useEffect(() => {
    if (arrivalCutoffRef.current === null && messages.length) {
      arrivalCutoffRef.current = Date.parse(messages[messages.length - 1].createdAt) || 0;
    }
  }, [messages]);

  useEffect(() => {
    if (!hasActiveBotStatusCard) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setStatusClock(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveBotStatusCard]);

  useEffect(() => {
    return () => revokeQueuedAssets(queuedFilesRef.current);
  }, []);

  useEffect(() => {
    return () => {
      const socket = chatSocketRef.current;
      chatSocketRef.current = null;
      try {
        socket?.close();
      } catch {
      }
    };
  }, []);

  useEffect(() => {
    saveStoredCustomEmojis(customEmojis);
  }, [customEmojis]);

  useEffect(() => {
    saveRecentEmojis(recentEmojis);
  }, [recentEmojis]);

  useEffect(() => {
    saveRecentStickers(recentStickers);
  }, [recentStickers]);

  useEffect(() => {
    savePickerTab(pickerTab);
  }, [pickerTab]);

  useEffect(() => {
    if (!queuedFiles.length) {
      setQueueExpanded(false);
    }
  }, [queuedFiles.length]);

  useLayoutEffect(() => {
    if (!emojiPanelOpen || !emojiTriggerRef.current || !emojiPopupRef.current || typeof window === "undefined") {
      return;
    }
    const updatePosition = () => {
      const rect = emojiTriggerRef.current?.getBoundingClientRect();
      // Its layout size: the opening spring scales it, and a measure taken
      // mid-spring would shrink it a little more each time.
      const popup = emojiPopupRef.current;
      if (!rect) {
        return;
      }
      const popupWidth = Math.min(Math.round(popup?.offsetWidth || 388), window.innerWidth - 24);
      const popupHeight = Math.min(Math.round(popup?.offsetHeight || 320), Math.min(Math.round(window.innerHeight * 0.52), 420));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - popupWidth - 12));
      const preferredTop = rect.bottom + 8;
      const fallbackTop = rect.top - popupHeight - 8;
      const top = preferredTop + popupHeight <= window.innerHeight - 12
        ? preferredTop
        : Math.max(12, fallbackTop);
      setEmojiPopupStyle({
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${popupWidth}px`,
        maxHeight: `${popupHeight}px`
      });
    };
    // Scrolling inside the picker (its sticker grid) does not move it.
    const handleScroll = (event) => {
      if (!emojiPopupRef.current?.contains(event.target)) {
        updatePosition();
      }
    };
    requestAnimationFrame(updatePosition);
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [emojiPanelOpen]);

  useLayoutEffect(() => {
    if (!filePickerOpen || !filePickerTriggerRef.current || !filePickerRef.current || typeof window === "undefined") return;
    const updatePosition = () => {
      const rect = filePickerTriggerRef.current?.getBoundingClientRect();
      const popupRect = filePickerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const popupWidth = Math.min(Math.max(300, Math.round(popupRect?.width || 360)), window.innerWidth - 24);
      const popupHeight = Math.min(Math.round(popupRect?.height || 380), Math.min(Math.round(window.innerHeight * 0.5), 420));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - popupWidth - 12));
      const preferredTop = rect.bottom + 8;
      const fallbackTop = rect.top - popupHeight - 8;
      const top = preferredTop + popupHeight <= window.innerHeight - 12
        ? preferredTop
        : Math.max(12, fallbackTop);
      setFilePickerStyle({
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${popupWidth}px`,
        maxHeight: `${popupHeight}px`
      });
    };
    requestAnimationFrame(updatePosition);
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [filePickerOpen, filePickerResults.length]);

  useLayoutEffect(() => {
    if (!botTooltipOpen || !botTriggerRef.current || !botTooltipRef.current || typeof window === "undefined") {
      return;
    }
    const updatePosition = () => {
      const rect = botTriggerRef.current?.getBoundingClientRect();
      const popupRect = botTooltipRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const popupWidth = Math.min(Math.round(popupRect?.width || 348), window.innerWidth - 24);
      const popupHeight = Math.min(Math.round(popupRect?.height || 292), Math.min(Math.round(window.innerHeight * 0.46), 360));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - popupWidth - 12));
      const preferredTop = rect.bottom + 8;
      const fallbackTop = rect.top - popupHeight - 8;
      const top = preferredTop + popupHeight <= window.innerHeight - 12
        ? preferredTop
        : Math.max(12, fallbackTop);
      setBotTooltipStyle({
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${popupWidth}px`,
        maxHeight: `${popupHeight}px`
      });
    };
    requestAnimationFrame(updatePosition);
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [botTooltipOpen, botCatalog.length, loadingBotCatalog]);

  useLayoutEffect(() => {
    if (!botMentionOpen || !composerInputWrapRef.current || !botMentionRef.current || typeof window === "undefined") {
      return;
    }
    const updatePosition = () => {
      const rect = composerInputWrapRef.current?.getBoundingClientRect();
      const popupRect = botMentionRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const popupWidth = Math.min(Math.max(260, Math.round(popupRect?.width || 320)), window.innerWidth - 24);
      const popupHeight = Math.min(Math.round(popupRect?.height || 220), Math.min(Math.round(window.innerHeight * 0.34), 260));
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - popupWidth - 12));
      const preferredTop = rect.top - popupHeight - 8;
      const fallbackTop = rect.bottom + 8;
      const top = preferredTop >= 12
        ? preferredTop
        : Math.min(window.innerHeight - popupHeight - 12, fallbackTop);
      setBotMentionStyle({
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${popupWidth}px`,
        maxHeight: `${popupHeight}px`
      });
    };
    requestAnimationFrame(updatePosition);
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [botMentionOpen, botMentionSuggestions.length, queuedFiles.length]);

  useEffect(() => {
    if (!botMentionOpen) {
      setActiveBotMentionIndex(0);
      return;
    }
    setActiveBotMentionIndex((prev) => Math.max(0, Math.min(prev, botMentionSuggestions.length - 1)));
  }, [botMentionOpen, botMentionSuggestions.length]);

  useEffect(() => {
    if (!botMentionOpen || !botMentionRef.current || !botMentionSuggestions.length) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      const activeOption = botMentionRef.current?.querySelector(".chatBotMentionOption.active");
      activeOption?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [botMentionOpen, activeBotMentionIndex, botMentionSuggestions.length]);

  useEffect(() => {
    if (!botMentionSessionKey) {
      setDismissedBotMentionKey("");
      return;
    }
    if (dismissedBotMentionKey && dismissedBotMentionKey !== botMentionSessionKey) {
      setDismissedBotMentionKey("");
    }
  }, [botMentionSessionKey, dismissedBotMentionKey]);

  useLayoutEffect(() => {
    if (!contextMenuState || !contextMenuRef.current || typeof window === "undefined") {
      return;
    }
    const updatePosition = () => {
      const menuRect = contextMenuRef.current?.getBoundingClientRect();
      if (!menuRect) {
        return;
      }
      const preferredLeft = contextMenuState.x + 8;
      const fallbackLeft = contextMenuState.x - menuRect.width - 8;
      const preferredTop = contextMenuState.y + 8;
      const fallbackTop = contextMenuState.y - menuRect.height - 8;
      const left = preferredLeft + menuRect.width <= window.innerWidth - 12
        ? preferredLeft
        : Math.max(12, fallbackLeft);
      const top = preferredTop + menuRect.height <= window.innerHeight - 12
        ? preferredTop
        : Math.max(12, fallbackTop);
      setContextMenuStyle({ left: `${left}px`, top: `${top}px` });
    };
    requestAnimationFrame(updatePosition);
    updatePosition();
  }, [contextMenuState]);

  useEffect(() => {
    if (!contextMenuState && !activeLightboxImageId) {
      return undefined;
    }
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        setContextMenuState(null);
        setActiveLightboxImageId("");
        return;
      }
      if (!activeLightboxImageId) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        navigateLightbox(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        navigateLightbox(1);
      }
    };
    const onPointerDown = () => setContextMenuState(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onPointerDown, true);
    };
  }, [activeLightboxImageId, contextMenuState]);

  useEffect(() => () => {
    if (botTooltipCloseTimerRef.current) {
      clearTimeout(botTooltipCloseTimerRef.current);
    }
  }, []);

  async function loadHistoryDay(dayKey) {
    if (!authToken || !dayKey) {
      return [];
    }
    const response = await apiRequest(`/api/chat/messages?dayKey=${encodeURIComponent(dayKey)}`, {
      token: authToken
    });
    const serverMessages = Array.isArray(response?.messages) ? response.messages.map((item) => normalizeMessage(item)) : [];
    if (serverMessages.length || !p2p || !hostClientId) {
      return serverMessages;
    }
    try {
      const legacyResult = await p2p.downloadFile(hostClientId, getHistoryPath(dayKey));
      const legacyText = await legacyResult.blob.text();
      const legacyMessages = parseHistoryText(legacyText);
      return legacyMessages.length ? legacyMessages : serverMessages;
    } catch (error) {
      if (!isMissingHistoryError(error)) {
        throw error;
      }
      return serverMessages;
    }
  }

  async function loadInitialHistory() {
    if (!authToken) {
      setMessages([]);
      setLoadedDays([]);
      loadedDaySetRef.current = new Set();
      setChatConnectionState("offline");
      return;
    }
    setLoadingToday(true);
    setComposerError("");
    try {
      let todayMessages = [];
      try {
        todayMessages = await loadHistoryDay(todayKey);
      } catch (error) {
        if (!isMissingHistoryError(error)) {
          throw error;
        }
      }
      loadedDaySetRef.current = new Set([todayKey]);
      setLoadedDays([todayKey]);
      setNextOlderDayKey(shiftDayKey(todayKey, -1));
      setHasOlderHistory(true);
      setMessages(mergeMessages([], todayMessages));
      pendingScrollModeRef.current = "bottom";
    } catch (error) {
      setComposerError(error?.message || "聊天室历史加载失败");
    } finally {
      setLoadingToday(false);
    }
  }

  useEffect(() => {
    loadInitialHistory();
  }, [authToken, todayKey]);

  useEffect(() => {
    if (!p2p || !botClientId) {
      setBotCatalog([]);
      setLoadingBotCatalog(false);
      return;
    }
    let cancelled = false;
    setLoadingBotCatalog(true);
    p2p.getBotCatalog(botClientId)
      .then((result) => {
        if (!cancelled) {
          setBotCatalog(Array.isArray(result?.bots) ? result.bots : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBotCatalog([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingBotCatalog(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [botClientId, p2p]);

  useEffect(() => {
    if (!authToken) {
      setChatConnectionState("offline");
      return undefined;
    }
    let active = true;
    let reconnectTimer = 0;
    let reconnectAttempts = 0;

    const connectChatSocket = () => {
      if (!active) {
        return;
      }
      setChatConnectionState("connecting");
      const socket = new WebSocket(toWsUrl(authToken, { channel: "chat" }));
      chatSocketRef.current = socket;

      socket.addEventListener("open", () => {
        reconnectAttempts = 0;
        if (active && chatSocketRef.current === socket) {
          setChatConnectionState("connected");
        }
      });

      socket.addEventListener("message", (event) => {
        try {
          const message = JSON.parse(String(event.data || "{}"));
          if (message?.type === "chat-room-error") {
            setMessage?.(message.message || "聊天室消息发送失败", "error");
            return;
          }
          if (message?.type !== "chat-room-message" || !message.payload) {
            return;
          }
          const nextMessage = normalizeMessage(message.payload);
          const container = listRef.current;
          const nearBottom = !container || container.scrollHeight - container.scrollTop - container.clientHeight < 120;
          if (nearBottom || nextMessage.author.id === currentUser?.id) {
            pendingScrollModeRef.current = "bottom";
          }
          setMessages((prev) => mergeMessages(prev, [nextMessage]));
          if (nextMessage.dayKey && !loadedDaySetRef.current.has(nextMessage.dayKey)) {
            loadedDaySetRef.current.add(nextMessage.dayKey);
            setLoadedDays((prev) => [...prev, nextMessage.dayKey]);
          }
        } catch {
        }
      });

      socket.addEventListener("close", () => {
        if (!active || chatSocketRef.current !== socket) {
          return;
        }
        setChatConnectionState("connecting");
        reconnectAttempts += 1;
        const delay = Math.min(5000, 800 * reconnectAttempts);
        reconnectTimer = window.setTimeout(connectChatSocket, delay);
      });

      socket.addEventListener("error", () => {
        try {
          socket.close();
        } catch {
        }
      });
    };

    connectChatSocket();
    return () => {
      active = false;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
      }
      if (chatSocketRef.current) {
        try {
          chatSocketRef.current.close();
        } catch {
        }
        chatSocketRef.current = null;
      }
    };
  }, [authToken, currentUser?.id, setMessage]);

  useLayoutEffect(() => {
    const container = listRef.current;
    if (!container) {
      return;
    }
    if (scrollRestoreRef.current) {
      const snapshot = scrollRestoreRef.current;
      container.scrollTop = Math.max(0, container.scrollHeight - snapshot.height + snapshot.top);
      scrollRestoreRef.current = null;
      return;
    }
    if (pendingScrollModeRef.current === "bottom") {
      container.scrollTop = container.scrollHeight;
      pendingScrollModeRef.current = "";
    }
  }, [messages]);

  async function loadOlderHistory() {
    if (!authToken || loadingOlder || !hasOlderHistory || !nextOlderDayKey) {
      return;
    }
    setLoadingOlder(true);
    const container = listRef.current;
    if (container) {
      scrollRestoreRef.current = { height: container.scrollHeight, top: container.scrollTop };
    }
    try {
      let cursor = nextOlderDayKey;
      let foundAny = false;
      let attempts = 0;
      while (cursor && attempts < 7 && canLoadOlder(cursor)) {
        attempts += 1;
        let dayMessages = [];
        try {
          dayMessages = await loadHistoryDay(cursor);
        } catch (error) {
          if (!isMissingHistoryError(error)) {
            throw error;
          }
        }
        loadedDaySetRef.current.add(cursor);
        setLoadedDays((prev) => (prev.includes(cursor) ? prev : [...prev, cursor]));
        const nextCursor = shiftDayKey(cursor, -1);
        setNextOlderDayKey(nextCursor);
        cursor = nextCursor;
        if (dayMessages.length) {
          foundAny = true;
          setMessages((prev) => mergeMessages(dayMessages, prev));
          break;
        }
      }
      if (!cursor || !canLoadOlder(cursor)) {
        setHasOlderHistory(false);
      } else if (!foundAny && attempts >= 7) {
        setHasOlderHistory(true);
      }
    } catch (error) {
      setMessage?.(error?.message || "加载更早聊天记录失败", "error");
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleScroll() {
    const container = listRef.current;
    if (!container || loadingOlder || !hasOlderHistory) {
      return;
    }
    if (container.scrollTop <= 72) {
      loadOlderHistory().catch(() => {});
    }
  }

  function enqueueFiles(fileList, source = "picker") {
    if (!hostClientId) {
      setComposerError("当前没有在线的存储终端，暂时无法发送图片或视频");
      return;
    }
    const selected = [...(fileList || [])].filter((file) => isSupportedQueuedFile(file));
    if (!selected.length) {
      if (source !== "silent") {
        setComposerError("仅支持图片或视频文件");
      }
      return;
    }
    setComposerError("");
    setQueuedFiles((prev) => {
      const remainingSlots = Math.max(0, CHAT_MAX_QUEUED_ATTACHMENTS - prev.length);
      const accepted = selected.slice(0, remainingSlots).map((file, index) => createQueuedAsset(file, `${source}-${index}`));
      if (!accepted.length) {
        revokeQueuedAssets(accepted);
        setComposerError(`最多只能暂存 ${CHAT_MAX_QUEUED_ATTACHMENTS} 个图片或视频附件`);
        return prev;
      }
      if (selected.length > remainingSlots) {
        setComposerError(`最多只能暂存 ${CHAT_MAX_QUEUED_ATTACHMENTS} 个图片或视频附件`);
      }
      return [...prev, ...accepted];
    });
  }

  function addFileReference(nasFile) {
    if (!nasFile?.id || !nasFile?.clientId || !nasFile?.path) return;
    setQueuedFiles((prev) => {
      if (prev.length >= CHAT_MAX_QUEUED_ATTACHMENTS) {
        setComposerError(`最多只能暂存 ${CHAT_MAX_QUEUED_ATTACHMENTS} 个附件`);
        return prev;
      }
      if (prev.some((item) => item.uploadedAttachment?.id === nasFile.id)) return prev;
      const mime = String(nasFile.mimeType || "");
      const kind = mime.startsWith("video/") ? "video" : mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : "file";
      return [...prev, {
        id: `ref-${nasFile.id}-${Math.random().toString(36).slice(2, 8)}`,
        file: null,
        nasFile,
        previewUrl: "",
        kind: "file-ref",
        status: "ready",
        progress: 100,
        error: "",
        uploadedAttachment: {
          id: nasFile.id,
          name: nasFile.name,
          mimeType: nasFile.mimeType || "application/octet-stream",
          size: nasFile.size || 0,
          path: nasFile.path,
          clientId: nasFile.clientId,
          kind: "file-ref"
        }
      }];
    });
    setFilePickerOpen(false);
    setFilePickerQuery("");
    setQueueExpanded(true);
    composerInputRef.current?.focus();
  }

  function patchQueuedFile(assetId, updater) {
    setQueuedFiles((prev) => prev.map((item) => {
      if (item.id !== assetId) {
        return item;
      }
      const patch = typeof updater === "function" ? updater(item) : updater;
      return patch ? { ...item, ...patch } : item;
    }));
  }

  function handlePickFiles(event) {
    enqueueFiles(event.target.files || [], "picker");
    event.target.value = "";
  }

  function handlePaste(event) {
    const items = [...(event.clipboardData?.items || [])];
    const files = items
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter(Boolean)
      .filter((file) => isSupportedQueuedFile(file));
    if (!files.length) {
      return;
    }
    event.preventDefault();
    enqueueFiles(files, "paste");
  }

  function handleComposerKeyDown(event) {
    if (botMentionOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveBotMentionIndex((prev) => (prev + 1) % botMentionSuggestions.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveBotMentionIndex((prev) => (prev - 1 + botMentionSuggestions.length) % botMentionSuggestions.length);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissedBotMentionKey(botMentionSessionKey);
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        applyBotMentionSuggestion(botMentionSuggestions[activeBotMentionIndex]);
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent?.isComposing) {
      return;
    }
    event.preventDefault();
    if (!sending) {
      handleSend();
    }
  }

  function handleDragEnter(event) {
    if ([...(event.dataTransfer?.items || [])].some((item) => item.kind === "file")) {
      event.preventDefault();
      setDragActive(true);
    }
  }

  function handleDragOver(event) {
    if ([...(event.dataTransfer?.items || [])].some((item) => item.kind === "file")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDragActive(true);
    }
  }

  function handleDragLeave(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setDragActive(false);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragActive(false);
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) {
      return;
    }
    enqueueFiles(files, "drop");
  }

  function removeQueuedFile(assetId) {
    setQueuedFiles((prev) => {
      const target = prev.find((item) => item.id === assetId);
      if (target) {
        revokeQueuedAssets([target]);
      }
      return prev.filter((item) => item.id !== assetId);
    });
  }

  function clearQueuedFiles() {
    setQueuedFiles((prev) => {
      revokeQueuedAssets(prev);
      return [];
    });
  }

  function retryQueuedFile(assetId) {
    patchQueuedFile(assetId, {
      status: "queued",
      progress: 0,
      error: ""
    });
    setComposerError("");
  }

  function retryFailedQueuedFiles() {
    setQueuedFiles((prev) => prev.map((item) => (
      item.status === "failed"
        ? { ...item, status: "queued", progress: 0, error: "" }
        : item
    )));
    setComposerError("");
  }

  function enterSelectionMode(messageId = "") {
    setSelectionMode(true);
    if (!messageId) {
      return;
    }
    setSelectedMessageIds((prev) => (prev.includes(messageId) ? prev : [...prev, messageId]));
  }

  function clearMessageSelection() {
    setSelectionMode(false);
    setSelectedMessageIds([]);
  }

  function toggleMessageSelection(messageId) {
    setSelectionMode(true);
    setSelectedMessageIds((prev) => (
      prev.includes(messageId)
        ? prev.filter((item) => item !== messageId)
        : [...prev, messageId]
    ));
  }

  function registerResolvedImage(attachmentId, resolvedUrl) {
    setResolvedImageUrls((prev) => (prev[attachmentId] === resolvedUrl ? prev : { ...prev, [attachmentId]: resolvedUrl }));
  }

  function openVideoAttachment(attachment) {
    if (!attachment?.clientId || !attachment?.path) {
      return;
    }
    setContextMenuState(null);
    setEmojiPanelOpen(false);
    openMediaPreview?.({
      name: attachment.name,
      path: attachment.path,
      clientId: attachment.clientId,
      contentHash: attachment.contentHash || "",
      mimeType: attachment.mimeType,
      size: attachment.size
    });
  }

  function getDisplayAttachments(message) {
    const hiddenIds = new Set();
    if (message?.card?.mediaAttachmentId) {
      hiddenIds.add(message.card.mediaAttachmentId);
    }
    return (message?.attachments || []).filter((attachment) => !hiddenIds.has(attachment.id));
  }

  async function retryBotJobById(clientId, jobId) {
    if (!jobId || !clientId || !p2p) {
      throw new Error("当前任务无法重新生成");
    }
    const result = await p2p.getBotJob(clientId, jobId);
    const job = result?.job;
    if (!job?.botId) {
      throw new Error("找不到原始任务上下文");
    }
    return p2p.invokeBot(clientId, {
      botId: job.botId,
      trigger: {
        type: String(job?.input?.triggerType || "manual"),
        rawText: String(job?.input?.rawText || ""),
        parsedArgs: job?.input?.parsedArgs && typeof job.input.parsedArgs === "object" ? job.input.parsedArgs : {}
      },
      requester: {
        userId: String(job?.requester?.userId || ""),
        displayName: String(job?.requester?.displayName || ""),
        role: String(job?.requester?.role || "user")
      },
      chat: job?.chat && typeof job.chat === "object"
        ? job.chat
        : {
          hostClientId: clientId,
          dayKey: getDayKey(),
          historyPath: getHistoryPath(getDayKey()),
          messageId: "",
          replyMode: "append-chat-history"
        },
      attachments: Array.isArray(job?.attachments) ? job.attachments : [],
      options: job?.options && typeof job.options === "object" ? job.options : {}
    });
  }

  function getBotJobActionTarget(message, action = {}) {
    return {
      jobId: String(action?.jobId || message?.bot?.jobId || "").trim(),
      clientId: String(action?.hostClientId || message?.hostClientId || "").trim(),
      botId: String(action?.botId || message?.bot?.botId || "").trim()
    };
  }

  function buildBotJobActionMessage(message, action = {}, job = null) {
    const target = getBotJobActionTarget(message, action);
    return {
      ...(message || {}),
      hostClientId: target.clientId || String(message?.hostClientId || ""),
      card: {
        ...(message?.card || {}),
        title: String(message?.card?.title || job?.botId || target.botId || "Bot").trim() || "Bot"
      },
      bot: {
        ...(message?.bot || {}),
        botId: String(job?.botId || target.botId || message?.bot?.botId || "").trim(),
        jobId: String(job?.jobId || target.jobId || "").trim()
      }
    };
  }

  async function continueBotJob(message, action = {}) {
    const { jobId, clientId } = getBotJobActionTarget(message, action);
    if (!jobId || !clientId || !p2p) {
      setMessage?.("当前任务无法继续等待", "warning");
      return;
    }
    botLogCacheRef.current.delete(`${clientId}:${jobId}`);
    const result = await p2p.getBotJob(clientId, jobId);
    const status = formatBotStatusText(result?.job?.status || "", result?.job?.phase || "");
    setMessage?.(`任务 ${jobId.slice(0, 12)} 当前状态：${status}`, "info");
    await openBotLogDialog(buildBotJobActionMessage(message, action, result?.job || null));
  }

  async function openChildBotLog(job) {
    const jobId = String(job?.jobId || "").trim();
    const clientId = String(botLogDialog.clientId || "").trim();
    if (!jobId || !clientId || !p2p) {
      setMessage?.("当前子任务没有可读取的日志", "warning");
      return;
    }
    const dayKey = String(job?.createdAt || "").slice(0, 10) || getDayKey();
    botLogCacheRef.current.delete(`${clientId}:${jobId}`);
    await openBotLogDialog({
      id: `bot-child-log:${jobId}`,
      hostClientId: clientId,
      dayKey,
      historyPath: getHistoryPath(dayKey),
      card: { title: String(job?.botId || "Bot") },
      bot: {
        botId: String(job?.botId || ""),
        jobId
      }
    });
  }

  async function retryChildBotJob(job) {
    const jobId = String(job?.jobId || "").trim();
    const clientId = String(botLogDialog.clientId || "").trim();
    if (!jobId || !clientId || !p2p) {
      setMessage?.("当前子任务无法重新生成", "warning");
      return;
    }
    const invoked = await retryBotJobById(clientId, jobId);
    if (invoked?.job?.jobId) {
      setMessage?.(`已重新提交子任务 ${invoked.job.jobId.slice(0, 12)}`, "success");
    } else {
      setMessage?.("已重新提交子任务", "success");
    }
  }

  function handleCardAction(message, action) {
    if (!action?.type) {
      return;
    }
    if (action.type === "invoke-bot") {
      const botId = String(action.botId || message?.bot?.botId || "").trim();
      const rawText = String(action.rawText || "").trim();
      const baseArgs = action?.parsedArgs && typeof action.parsedArgs === "object"
        ? action.parsedArgs
        : (rawText ? { prompt: rawText } : {});
      const parsedArgs = {
        ...(baseArgs && typeof baseArgs === "object" ? baseArgs : {}),
        __actionLabel: String(action.label || "").trim()
      };
      const replyMode = String(parsedArgs.__chatReplyMode || "append-chat-history").trim() || "append-chat-history";
      if (!botId || !message?.hostClientId || !p2p) {
        setMessage?.("当前动作无法执行", "warning");
        return;
      }
      p2p.invokeBot(message.hostClientId, {
        botId,
        trigger: {
          type: "card-action",
          rawText,
          parsedArgs
        },
        requester: {
          userId: String(currentUser?.id || ""),
          displayName: String(currentUser?.displayName || ""),
          role: String(currentUser?.role || "user")
        },
        chat: {
          hostClientId: message.hostClientId,
          dayKey: message.dayKey,
          historyPath: message.historyPath,
          messageId: message.id,
          replyMode
        }
      })
        .then((invoked) => {
          if (invoked?.job?.jobId) {
            setMessage?.(`已执行 ${action.label}，任务 ${invoked.job.jobId.slice(0, 12)} 已创建`, "success");
          }
        })
        .catch((error) => {
          setMessage?.(error?.message || "动作执行失败", "error");
        });
      return;
    }
    if (action.type === "retry-bot-job") {
      const { jobId, clientId } = getBotJobActionTarget(message, action);
      if (!jobId || !clientId || !p2p) {
        setMessage?.("当前任务无法重新生成", "warning");
        return;
      }
      retryBotJobById(clientId, jobId)
        .then((invoked) => {
          if (invoked?.job?.jobId) {
            setMessage?.(`已重新提交任务 ${invoked.job.jobId.slice(0, 12)}`, "success");
          }
        })
        .catch((error) => {
          setMessage?.(error?.message || "重新生成失败", "error");
        });
      return;
    }
    if (action.type === "continue-bot-job") {
      continueBotJob(message, action).catch((error) => {
        setMessage?.(error?.message || "继续等待失败", "error");
      });
      return;
    }
    if (action.type === "cancel-bot-job") {
      const { jobId, clientId } = getBotJobActionTarget(message, action);
      if (!jobId || !clientId || !p2p) {
        setMessage?.("当前任务无法取消", "warning");
        return;
      }
      p2p.cancelBotJob(clientId, jobId)
        .then(() => {
          setMessage?.("已请求停止生成", "success");
        })
        .catch((error) => {
          setMessage?.(error?.message || "停止生成失败", "error");
        });
      return;
    }
    if (action.type === "open-bot-log") {
      openBotLogDialog(buildBotJobActionMessage(message, action)).catch((error) => {
        setMessage?.(error?.message || "读取日志失败", "error");
      });
      return;
    }
    if (action.type === "open-url" && action.url) {
      window.open(action.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (action.type === "open-attachment" && action.attachmentId) {
      const attachment = (message?.attachments || []).find((item) => item.id === action.attachmentId);
      if (!attachment) {
        setMessage?.("资源尚未准备好", "warning");
        return;
      }
      if (isVideoAttachment(attachment)) {
        openVideoAttachment(attachment);
        return;
      }
      if (isImageAttachment(attachment)) {
        openLightbox(attachment.id);
        return;
      }
      setMessage?.("当前资源暂不支持直接预览", "warning");
    }
  }

  function shouldRenderStandaloneMessageText(message) {
    const text = String(message?.text || "").trim();
    if (!text) {
      return false;
    }
    // ai-answer / image-analysis cards always display message.text inside the card body area
    if (["ai-answer", "image-analysis"].includes(message?.card?.type)) {
      return false;
    }
    const cardBody = String(message?.card?.body || "").trim();
    return !cardBody || cardBody !== text;
  }

  function getAiChatStatusBody(message, cardStatus) {
    const rawBody = String(message?.card?.body || "").trim();
    const normalized = rawBody.toLowerCase();
    if (rawBody && normalized !== "running" && normalized !== "queued" && normalized !== "processing") {
      return rawBody;
    }
    if (cardStatus === "queued") {
      return "AI 已收到请求，正在排队。";
    }
    return "AI 正在处理这条消息。可以点“查看日志”了解当前步骤。";
  }

  function renderMessageCardBody(message) {
    if (!message?.card) {
      return null;
    }
    const mediaAttachment = message.card.mediaAttachmentId
      ? message.attachments.find((attachment) => attachment.id === message.card.mediaAttachmentId)
      : null;
    const cardStatus = String(message.card.status || "");
    const isAiChatStatusCard = message.card.type === "bot-status"
      && String(message?.bot?.botId || "").trim() === "ai.chat";
    const isActiveBotStatusCard = isActiveStatusCard(message);
    const elapsedText = isActiveBotStatusCard
      ? `${cardStatus === "queued" ? "已等待" : "已耗时"} ${formatElapsedTime(message.createdAt, statusClock)}`
      : "";
    const showProgress = typeof message.card.progress === "number"
      && !isAiChatStatusCard
      && !["succeeded", "failed", "cancelled"].includes(cardStatus);
    const cardBody = isAiChatStatusCard
      ? getAiChatStatusBody(message, cardStatus)
      : String(message.card.body || "").trim() || (["ai-answer", "image-analysis"].includes(message.card.type) ? String(message.text || "").trim() : "");
    const cardActions = Array.isArray(message.card.actions) ? [...message.card.actions] : [];
    if (isAiChatStatusCard && String(message?.bot?.jobId || "").trim() && !cardActions.some((action) => action?.type === "open-bot-log")) {
      cardActions.push({ type: "open-bot-log", label: "查看日志" });
    }
    const showAgentStatus = isAiChatStatusCard
      && message.card.graphState
      && typeof message.card.graphState === "object"
      && ["queued", "running"].includes(cardStatus);
    const modelChoices = Array.isArray(message.card.modelChoices) ? message.card.modelChoices : [];
    const modelChoiceGroups = groupModelChoicesByProvider(modelChoices);
    return (
      <div className={`chatDynamicCard status-${cardStatus || "info"}`}>
        {message.card.imageUrl ? <img className={`chatDynamicCardCover fit-${String(message.card.imageFit || "cover")}`} src={message.card.imageUrl} alt={message.card.imageAlt || message.card.title || "封面"} referrerPolicy="no-referrer" /> : null}
        <div className="chatDynamicCardHeader">
          <div className="chatDynamicCardTitleBlock">
            {/* The AI status names the job and its stage itself. */}
            {showAgentStatus ? null : (
              <div className="chatDynamicCardTitleRow">
                {isAiChatStatusCard
                  ? <AiOrb size={30} state={cardStatus === "queued" ? "listening" : cardStatus === "running" ? "thinking" : ["failed", "cancelled"].includes(cardStatus) ? "error" : "idle"} />
                  : <span className={`chatDynamicStatusDot status-${cardStatus || "info"}`} aria-hidden="true" />}
                <Text>{message.card.title || message.author.displayName}</Text>
              </div>
            )}
            {message.card.subtitle && !showAgentStatus ? <Caption1>{message.card.subtitle}</Caption1> : null}
            {message.card.badges?.length ? (
              <div className="chatDynamicCardBadges">
                {message.card.badges.map((badge, index) => (
                  <Badge key={`${badge.label}:${index}`} appearance={badge.appearance || "tint"} color={badge.color || "informative"} size="small">
                    {badge.label}
                  </Badge>
                ))}
              </div>
            ) : null}
            {modelChoices.length ? (
              <div className="chatModelChoiceSection">
                <Caption1>点击模型标签，会自动把切换命令写入输入框。</Caption1>
                <div className="chatModelChoiceGroups">
                  {modelChoiceGroups.map((group, groupIndex) => {
                    const defaultOpen = group.hasTextDefault || group.hasVisionDefault || groupIndex === 0;
                    const open = isModelChoiceGroupOpen(message.id, group.key, defaultOpen);
                    return (
                      <section key={`${message.id}:provider-group:${group.key}`} className={`chatModelChoiceGroup provider-${group.key}${open ? " open" : ""}`}>
                        <button
                          type="button"
                          className="chatModelChoiceGroupToggle"
                          aria-expanded={open}
                          onClick={() => toggleModelChoiceGroup(message.id, group.key, defaultOpen)}
                        >
                          <span className="chatModelChoiceGroupTitle">
                            <span className="chatModelChoiceGroupChevron" aria-hidden="true" />
                            <span>{group.label}</span>
                          </span>
                          <span className="chatModelChoiceGroupMeta">
                            {group.hasTextDefault ? <span className="chatModelChoiceGroupFlag">文本默认</span> : null}
                            {group.hasVisionDefault ? <span className="chatModelChoiceGroupFlag">看图默认</span> : null}
                            <span className="chatModelChoiceGroupCount">{group.choices.length}</span>
                          </span>
                        </button>
                        {open ? (
                          <div className="chatModelChoiceGrid">
                            {group.choices.map((choice) => (
                              <button
                                key={`${message.id}:model-choice:${choice.index}:${choice.command}`}
                                type="button"
                                className={`chatModelChoiceButton provider-${toChoiceToken(choice.provider)}${choice.isTextDefault ? " is-text-default" : ""}${choice.isVisionDefault ? " is-vision-default" : ""}`}
                                title={choice.title || choice.command}
                                onClick={() => handleModelChoiceClick(choice)}
                              >
                                {choice.label}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </section>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {showAgentStatus
              ? <AgentStatus graphState={message.card.graphState} status={cardStatus} elapsedText={elapsedText} detailBody={cardBody} />
              : cardBody ? <MarkdownBlock className="chatMarkdownBlock chatDynamicMarkdown" text={cardBody} /> : null}
          </div>
        </div>
        {isActiveBotStatusCard && !showAgentStatus ? (
          <div className="chatDynamicMetaRow">
            <Caption1>{elapsedText}</Caption1>
            {typeof message.card.progress === "number" && !isAiChatStatusCard ? <Caption1>{Math.round(message.card.progress)}%</Caption1> : null}
          </div>
        ) : null}
        {showProgress ? (
          <div className="chatDynamicProgress">
            <div className="chatDynamicProgressBar">
              <div className="chatDynamicProgressValue" style={{ width: `${Math.max(0, Math.min(100, message.card.progress))}%` }} />
            </div>
            {!isActiveBotStatusCard ? <Caption1>{Math.round(message.card.progress)}%</Caption1> : null}
          </div>
        ) : null}
        {mediaAttachment && isVideoAttachment(mediaAttachment) ? (
          <div className="chatDynamicMediaStage">
            <ChatVideoAttachmentPreview
              attachment={mediaAttachment}
              p2p={p2p}
              onOpenVideo={openVideoAttachment}
              onResolvedPreview={registerResolvedImage}
            />
          </div>
        ) : null}
        {cardActions.length ? (
          <div className="chatDynamicActionRow">
            {cardActions.map((action) => (
              <button key={`${message.id}:${action.type}:${action.label}`} type="button" className="chatDynamicActionButton" onClick={() => handleCardAction(message, action)}>
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  function isCompletedAiChatBotMessage(message) {
    if (String(message?.bot?.botId || "").trim() !== "ai.chat") {
      return false;
    }
    if (!String(message?.bot?.jobId || "").trim()) {
      return false;
    }
    const status = String(message?.card?.status || "succeeded").trim().toLowerCase();
    return !["queued", "running", "info"].includes(status);
  }

  async function openBotLogDialog(message) {
    const jobId = String(message?.bot?.jobId || "").trim();
    const clientId = String(message?.hostClientId || "").trim();
    if (!jobId || !clientId || !p2p) {
      setMessage?.("当前消息没有可读取的日志", "warning");
      return;
    }
    const cacheKey = `${clientId}:${jobId}`;
    const cached = botLogCacheRef.current.get(cacheKey);
    const title = `${String(message?.card?.title || message?.bot?.botId || "Bot").trim() || "Bot"} · ${jobId.slice(0, 12)}`;
    setBotLogDialog({
      open: true,
      title,
      content: cached?.content || "",
      clientId,
      jobId,
      summaryText: cached?.summaryText || "",
      traceText: cached?.traceText || "",
      pendingConfirmation: cached?.pendingConfirmation || null,
      childJobs: Array.isArray(cached?.childJobs) ? cached.childJobs : [],
      loading: !cached,
      truncated: Boolean(cached?.truncated),
      error: ""
    });
    if (cached) {
      return;
    }
    try {
      const result = await p2p.getBotJobLog(clientId, jobId, {
        maxBytes: 96 * 1024,
        includeTrace: true,
        includeChildJobs: true,
        maxTraceEvents: 60,
        childJobLimit: 20
      });
      const childJobs = Array.isArray(result?.childJobs) ? result.childJobs : [];
      const pendingConfirmation = result?.agentTrace?.pendingConfirmation && typeof result.agentTrace.pendingConfirmation === "object"
        ? result.agentTrace.pendingConfirmation
        : null;
      const next = {
        content: String(result?.log?.content || "").trim() || "暂无日志内容",
        summaryText: formatBotJobSummary(result?.job || null, childJobs),
        traceText: formatAgentTraceText(result?.agentTrace || null),
        pendingConfirmation,
        childJobs,
        truncated: result?.log?.truncated === true
      };
      botLogCacheRef.current.set(cacheKey, next);
      setBotLogDialog({
        open: true,
        title,
        content: next.content,
        clientId,
        jobId,
        summaryText: next.summaryText,
        traceText: next.traceText,
        pendingConfirmation: next.pendingConfirmation,
        childJobs: next.childJobs,
        loading: false,
        truncated: next.truncated,
        error: ""
      });
    } catch (error) {
      setBotLogDialog({
        open: true,
        title,
        content: "",
        clientId,
        jobId,
        summaryText: "",
        traceText: "",
        pendingConfirmation: null,
        childJobs: [],
        loading: false,
        truncated: false,
        error: String(error?.message || "读取日志失败").trim()
      });
    }
  }

  function closeBotLogDialog() {
    setBotLogDialog((prev) => ({ ...prev, open: false }));
  }

  async function copyTextToClipboard(value, successMessage) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage?.(successMessage || "已复制", "success");
    } catch (error) {
      setMessage?.(error?.message || "复制失败", "error");
    }
  }

  function buildMessageClipboardText(message) {
    const lines = [];
    if (message?.author?.displayName) {
      lines.push(message.author.displayName);
    }
    if (message?.createdAt) {
      lines.push(message.createdAt);
    }
    if (message?.text) {
      lines.push(message.text);
    }
    if (isStickerCard(message?.card)) {
      lines.push(stickerLabel(message.card));
    }
    if (Array.isArray(message?.attachments) && message.attachments.length) {
      lines.push(`附件: ${message.attachments.map((item) => item.name).join(", ")}`);
    }
    return lines.join("\n");
  }

  function insertQuoteIntoDraft(messagesToQuote) {
    if (!messagesToQuote?.length) {
      return;
    }
    const quoteBlock = buildQuoteBlock(messagesToQuote);
    setDraft((prev) => (prev.trim() ? `${quoteBlock}\n\n${prev}` : `${quoteBlock}\n`));
    setSelectionMode(false);
    setSelectedMessageIds([]);
    setContextMenuState(null);
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }

  async function handleCustomEmojiUpload(event) {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length) {
      return;
    }
    const nextItems = [];
    for (const file of files) {
      if (!/^image\//i.test(String(file.type || ""))) {
        setMessage?.("自定义表情仅支持图片文件", "error");
        continue;
      }
      if (file.size > CHAT_CUSTOM_EMOJI_MAX_BYTES) {
        setMessage?.(`表情 ${file.name} 超过 ${formatBytes(CHAT_CUSTOM_EMOJI_MAX_BYTES)}，请压缩后再上传`, "error");
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        nextItems.push({
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          dataUrl,
          mimeType: file.type || "image/png"
        });
      } catch (error) {
        setMessage?.(error?.message || `读取表情 ${file.name} 失败`, "error");
      }
    }
    if (!nextItems.length) {
      return;
    }
    setCustomEmojis((prev) => [...nextItems, ...prev].slice(0, CHAT_CUSTOM_EMOJI_MAX_ITEMS));
    setMessage?.(`已添加 ${nextItems.length} 个自定义表情`, "success");
  }

  async function addImageAttachmentToCustomEmoji(attachment) {
    if (!p2p || !attachment?.clientId || !attachment?.path || !isImageAttachment(attachment)) {
      setMessage?.("当前图片无法加入自定义表情", "error");
      return;
    }
    try {
      let result;
      if (Number(attachment.size || 0) > CHAT_CUSTOM_EMOJI_MAX_BYTES) {
        result = await p2p.previewImageCompressed(attachment.clientId, attachment.path);
      } else {
        result = await p2p.downloadFile(attachment.clientId, attachment.path);
      }
      let blob = result?.blob;
      let mimeType = result?.meta?.mimeType || blob?.type || attachment.mimeType || "image/png";
      if (!blob) {
        throw new Error("读取图片失败");
      }
      if (blob.size > CHAT_CUSTOM_EMOJI_MAX_BYTES) {
        const thumb = await p2p.thumbnailFile(attachment.clientId, attachment.path);
        blob = thumb?.blob || blob;
        mimeType = thumb?.meta?.mimeType || mimeType;
      }
      if (blob.size > CHAT_CUSTOM_EMOJI_MAX_BYTES) {
        throw new Error(`图片仍超过 ${formatBytes(CHAT_CUSTOM_EMOJI_MAX_BYTES)}，无法作为表情保存`);
      }
      const dataUrl = await readFileAsDataUrl(new File([blob], attachment.name || "emoji.png", { type: mimeType }));
      setCustomEmojis((prev) => [
        {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name: attachment.name || "聊天图片表情",
          dataUrl,
          mimeType
        },
        ...prev
      ].slice(0, CHAT_CUSTOM_EMOJI_MAX_ITEMS));
      setMessage?.("已加入自定义表情", "success");
    } catch (error) {
      setMessage?.(error?.message || "加入自定义表情失败", "error");
    }
  }

  function removeCustomEmoji(emojiId) {
    setCustomEmojis((prev) => prev.filter((item) => item.id !== emojiId));
  }

  function insertTextAtComposerCursor(value) {
    const input = composerInputRef.current;
    const nextValue = String(value || "");
    if (!input) {
      setDraft((prev) => `${prev}${nextValue}`);
      return;
    }
    const start = Number.isFinite(input.selectionStart) ? input.selectionStart : draft.length;
    const end = Number.isFinite(input.selectionEnd) ? input.selectionEnd : draft.length;
    const updated = `${draft.slice(0, start)}${nextValue}${draft.slice(end)}`;
    setDraft(updated);
    requestAnimationFrame(() => {
      input.focus();
      const caret = start + nextValue.length;
      input.setSelectionRange(caret, caret);
    });
  }

  function fillComposerWithCommand(value) {
    const command = String(value || "").trim();
    if (!command) {
      return;
    }
    setDraft(command);
    setComposerCursor(command.length);
    setComposerError("");
    requestAnimationFrame(() => {
      const input = composerInputRef.current;
      input?.focus();
      input?.setSelectionRange(command.length, command.length);
    });
  }

  function handleModelChoiceClick(choice) {
    const command = String(choice?.command || "").trim();
    if (!command) {
      return;
    }
    fillComposerWithCommand(command);
    setMessage?.(`已写入 ${command}，回车即可发送`, "success");
  }

  function isModelChoiceGroupOpen(messageId, groupKey, defaultOpen = false) {
    const messageState = modelChoiceGroupState[messageId];
    if (!messageState || typeof messageState[groupKey] !== "boolean") {
      return defaultOpen;
    }
    return messageState[groupKey];
  }

  function toggleModelChoiceGroup(messageId, groupKey, defaultOpen = false) {
    setModelChoiceGroupState((prev) => {
      const messageState = prev[messageId] && typeof prev[messageId] === "object"
        ? prev[messageId]
        : {};
      const current = typeof messageState[groupKey] === "boolean"
        ? messageState[groupKey]
        : defaultOpen;
      return {
        ...prev,
        [messageId]: {
          ...messageState,
          [groupKey]: !current
        }
      };
    });
  }

  function handleEmojiPick(emojiChar) {
    setEmojiPanelOpen(false);
    setRecentEmojis((prev) => [emojiChar, ...prev.filter((item) => item !== emojiChar)].slice(0, 18));
    insertTextAtComposerCursor(emojiChar);
  }

  async function sendCustomEmoji(emojiItem) {
    try {
      const file = await dataUrlToFile(emojiItem.dataUrl, emojiItem.name, emojiItem.mimeType);
      if (draft.trim() || queuedFiles.length) {
        enqueueFiles([file], "emoji");
        setEmojiPanelOpen(false);
        requestAnimationFrame(() => composerInputRef.current?.focus());
        return;
      }
      const queuedAsset = createQueuedAsset(file, "emoji-send");
      try {
        await sendChatMessage({
          textOverride: "",
          queuedAssets: [queuedAsset],
          clearDraftOnSuccess: false,
          clearQueueOnSuccess: false,
          successMessage: "已发送自定义表情"
        });
      } finally {
        revokeQueuedAssets([queuedAsset]);
      }
      setEmojiPanelOpen(false);
    } catch (error) {
      setMessage?.(error?.message || "发送表情失败", "error");
    }
  }

  // A sticker goes at once as a message of its own; the draft stays as it is.
  async function sendSticker(pack, sticker) {
    setRecentStickers((prev) => [
      { pack: pack.id, id: sticker.id, title: sticker.title },
      ...prev.filter((item) => item.pack !== pack.id || item.id !== sticker.id)
    ].slice(0, CHAT_RECENT_STICKER_MAX_ITEMS));
    setEmojiPanelOpen(false);
    await sendChatMessage({
      textOverride: "",
      queuedAssets: [],
      card: stickerCard(pack, sticker),
      clearDraftOnSuccess: false,
      clearQueueOnSuccess: false,
      focusComposer: hasFinePointer()
    });
  }

  async function copySelectedMessages() {
    if (!selectedMessages.length) {
      return;
    }
    await copyTextToClipboard(selectedMessages.map((message) => buildMessageClipboardText(message)).join("\n\n"), `已复制 ${selectedMessages.length} 条消息`);
  }

  async function sendChatMessage(options = {}) {
    const {
      textOverride,
      queuedAssets = queuedFilesRef.current,
      clearDraftOnSuccess = true,
      clearQueueOnSuccess = true,
      successMessage,
      card = null,
      focusComposer = true
    } = options;

    if (!authToken) {
      setComposerError("当前登录状态失效，请重新登录");
      return false;
    }
    const text = String(textOverride ?? draft).trim();
    const currentQueue = queuedAssets;
    if (!text && !currentQueue.length && !card) {
      setComposerError("请输入消息或选择图片/视频");
      return false;
    }
    if (currentQueue.length && (!p2p || !hostClientId)) {
      setComposerError("当前没有在线的存储终端，无法发送附件");
      return false;
    }
    if (!currentUser?.id) {
      setComposerError("当前用户信息无效，请重新登录");
      return false;
    }

    setSending(true);
    setComposerError("");
    const createdAt = new Date().toISOString();
    const dayKey = getDayKey(new Date(createdAt));
    const historyPath = getHistoryPath(dayKey);
    const botInvocation = resolveBotInvocation(text);
    const targetClientId = botInvocation?.supported ? botClientId : hostClientId;
    try {
      const attachments = [];
      let failedUploads = 0;
      for (const [index, asset] of currentQueue.entries()) {
        if (asset.kind === "file-ref" && asset.uploadedAttachment?.path) {
          attachments.push(asset.uploadedAttachment);
          continue;
        }
        const file = asset.file;
        if (asset.uploadedAttachment?.path && asset.uploadedAttachment.clientId === targetClientId) {
          attachments.push(asset.uploadedAttachment);
          patchQueuedFile(asset.id, { status: "uploaded", progress: 100, error: "" });
          continue;
        }
        const relativePath = buildAttachmentPath(dayKey, currentUser.id, file.name, index);
        patchQueuedFile(asset.id, { status: "uploading", progress: 0, error: "" });
        try {
          await p2p.uploadFile(targetClientId, relativePath, file, {
            uploadName: file.name,
            onProgress: ({ progress }) => {
              patchQueuedFile(asset.id, {
                status: "uploading",
                progress: Math.max(0, Math.min(100, Number(progress) || 0)),
                error: ""
              });
            }
          });
          const uploadedAttachment = {
            id: `${targetClientId}:${relativePath}`,
            name: file.name,
            mimeType: file.type || "application/octet-stream",
            size: file.size,
            path: relativePath,
            clientId: targetClientId,
            kind: String(file.type || "").startsWith("video/") ? "video" : "image"
          };
          attachments.push(uploadedAttachment);
          patchQueuedFile(asset.id, {
            status: "uploaded",
            progress: 100,
            error: "",
            uploadedAttachment
          });
        } catch (error) {
          failedUploads += 1;
          patchQueuedFile(asset.id, {
            status: "failed",
            progress: 0,
            error: error?.message || "上传失败"
          });
        }
      }
      if (failedUploads) {
        throw new Error(`有 ${failedUploads} 个附件上传失败，请重试失败项后再发送`);
      }
      const message = normalizeMessage({
        id: `${currentUser.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        createdAt,
        dayKey,
        historyPath,
        hostClientId: targetClientId,
        attachments,
        card,
        author: {
          id: currentUser.id,
          displayName: currentUser.displayName,
          avatarUrl: currentUser.avatarUrl || "",
          avatarClientId: currentUser.avatarClientId || "",
          avatarPath: currentUser.avatarPath || "",
          avatarFileId: currentUser.avatarFileId || ""
        }
      });
      const result = await apiRequest("/api/chat/messages", {
        method: "POST",
        token: authToken,
        body: message
      });
      const storedMessage = normalizeMessage(result?.message || message);
      setMessages((prev) => mergeMessages(prev, [storedMessage]));

      if (botInvocation) {
        if (!botInvocation.supported) {
          setMessage?.("@bili 目前支持 login/status/logout，或 bilibili 链接 / BV 号", "warning");
        } else {
        if (!botClientId || !p2p) {
          setMessage?.("当前没有在线的存储终端，暂时无法调用 bot", "warning");
        } else {
        try {
          const fileRefAttachment = attachments.find((a) => a.kind === "file-ref");
          const enrichedParsedArgs = {
            ...(botInvocation.parsedArgs || {}),
            ...(fileRefAttachment && !(botInvocation.parsedArgs || {}).fileId ? { fileId: fileRefAttachment.id } : {})
          };
          const invoked = await p2p.invokeBot(botClientId, {
            botId: botInvocation.botId,
            trigger: {
              type: "chat-mention",
              rawText: botInvocation.rawText,
              parsedArgs: enrichedParsedArgs
            },
            requester: {
              userId: currentUser.id,
              displayName: currentUser.displayName,
              role: currentUser.role || "user"
            },
            chat: {
              hostClientId: botClientId,
              dayKey,
              historyPath,
              messageId: message.id,
              replyMode: "append-chat-history"
            },
            attachments
          });
          if (invoked?.job?.jobId) {
            setMessage?.(`已交给 ${botInvocation.mention} 处理，任务 ${invoked.job.jobId.slice(0, 12)} 已创建`, "success");
          }
        } catch (botError) {
          setMessage?.(botError?.message || `${botInvocation.mention} 任务创建失败`, "error");
        }
        }
        }
      }

      pendingScrollModeRef.current = "bottom";
      if (clearDraftOnSuccess) {
        setDraft("");
      }
      if (clearQueueOnSuccess) {
        clearQueuedFiles();
      }
      setLoadedDays((prev) => (prev.includes(dayKey) ? prev : [dayKey, ...prev]));
      loadedDaySetRef.current.add(dayKey);
      if (focusComposer) {
        composerInputRef.current?.focus();
      }
      if (successMessage) {
        setMessage?.(successMessage, "success");
      }
      return true;
    } catch (error) {
      setComposerError(error?.message || "消息发送失败");
      setMessage?.(error?.message || "消息发送失败", "error");
      return false;
    } finally {
      setSending(false);
    }
  }

  async function forwardSelectedMessages() {
    if (!selectedMessages.length) {
      return;
    }
    const forwarded = await sendChatMessage({
      textOverride: buildForwardBlock(selectedMessages),
      queuedAssets: [],
      clearDraftOnSuccess: false,
      clearQueueOnSuccess: false,
      successMessage: `已转发 ${selectedMessages.length} 条消息`
    });
    if (forwarded) {
      clearMessageSelection();
    }
  }

  async function handleSend() {
    await sendChatMessage();
  }

  function applyBotMentionSuggestion(suggestion) {
    if (!suggestion?.alias || !botMentionContext) {
      return;
    }
    const before = draft.slice(0, botMentionContext.start);
    const after = draft.slice(botMentionContext.end);
    const inserted = `@${suggestion.alias} `;
    const updated = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    setDraft(updated);
    setComposerCursor(nextCursor);
    setDismissedBotMentionKey("");
    requestAnimationFrame(() => {
      const input = composerInputRef.current;
      if (!input) {
        return;
      }
      input.focus();
      input.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function resolveBotInvocation(text = "") {
    const raw = String(text || "").trim();
    if (!raw) {
      return null;
    }
    const mentionMatch = raw.match(/(?:^|\s)@(?<alias>[\p{L}\p{N}._-]+)(?=\s|$)/iu);
    const alias = String(mentionMatch?.groups?.alias || "").trim().toLowerCase();
    if (!alias) {
      return null;
    }
    const target = botCatalog.find((item) => [item.botId, ...(item.aliases || [])]
      .map((value) => String(value || "").toLowerCase())
      .includes(alias));
    if (!target) {
      return parseChatBotInvocation(raw);
    }
    const afterMention = raw.slice(mentionMatch.index + mentionMatch[0].length).trim();
    if (target.botId === "ai.chat") {
      return {
        botId: target.botId,
        mention: mentionMatch[0].trim(),
        rawText: raw,
        supported: true,
        parsedArgs: { prompt: afterMention }
      };
    }
    if (target.botId === "bilibili.downloader") {
      const commandToken = String(afterMention.split(/\s+/)[0] || "").trim().replace(/^\//, "").toLowerCase();
      const action = new Map([
        ["login", "login"],
        ["登录", "login"],
        ["status", "status"],
        ["状态", "status"],
        ["logout", "logout"],
        ["退出", "logout"],
        ["relogin", "relogin"],
        ["重新登录", "relogin"]
      ]).get(commandToken);
      if (action) {
        return {
          botId: target.botId,
          mention: mentionMatch[0].trim(),
          rawText: raw,
          supported: true,
          parsedArgs: { action }
        };
      }
      const sourceMatch = afterMention.match(/https?:\/\/\S+|\bBV[0-9A-Za-z]+\b/i);
      const source = String(sourceMatch?.[0] || "").trim();
      const supported = !source
        ? false
        : /^BV[0-9A-Za-z]+$/i.test(source)
          ? true
          : (() => {
              try {
                const url = new URL(source);
                const hostname = String(url.hostname || "").toLowerCase();
                return hostname === "b23.tv" || hostname === "www.bilibili.com" || hostname === "bilibili.com" || hostname.endsWith(".bilibili.com");
              } catch {
                return false;
              }
            })();
      return {
        botId: target.botId,
        mention: mentionMatch[0].trim(),
        rawText: raw,
        supported,
        parsedArgs: { source }
      };
    }
    return {
      botId: target.botId,
      mention: mentionMatch[0].trim(),
      rawText: raw,
      supported: true,
      parsedArgs: afterMention ? { prompt: afterMention } : {}
    };
  }

  function applyBotDraft(command) {
    const prefix = String(command || "").trim();
    if (!prefix) {
      return;
    }
    setDraft((prev) => {
      const previous = String(prev || "").trim();
      return previous ? `${previous}\n${prefix}` : `${prefix} `;
    });
    setDismissedBotMentionKey("");
    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
    });
  }

  function openBotTooltip() {
    if (botTooltipCloseTimerRef.current) {
      clearTimeout(botTooltipCloseTimerRef.current);
      botTooltipCloseTimerRef.current = null;
    }
    setEmojiPanelOpen(false);
    setBotTooltipOpen(true);
  }

  function scheduleCloseBotTooltip() {
    if (botTooltipCloseTimerRef.current) {
      clearTimeout(botTooltipCloseTimerRef.current);
    }
    botTooltipCloseTimerRef.current = setTimeout(() => {
      setBotTooltipOpen(false);
      botTooltipCloseTimerRef.current = null;
    }, 120);
  }

  const emojiSections = EMOJI_CATEGORY_ORDER.map((key) => ({
    key,
    label: EMOJI_CATEGORIES[key].label,
    emojis: key === "recent" ? recentEmojis : EMOJI_CATEGORIES[key].emojis
  }));

  const renderedItems = useMemo(() => {
    const items = [];
    let lastDayKey = "";
    let previousMessage = null;
    for (const message of messages) {
      if (message.dayKey !== lastDayKey) {
        lastDayKey = message.dayKey;
        items.push({ type: "day", id: `day-${message.dayKey}`, dayKey: message.dayKey });
        previousMessage = null;
      }
      const compact = shouldCompactMessage(previousMessage, message);
      items.push({ type: "message", id: message.id, message, compact });
      previousMessage = message;
    }
    return items;
  }, [messages]);

  const failedQueuedCount = queuedFiles.filter((item) => item.status === "failed").length;
  const uploadingQueuedCount = queuedFiles.filter((item) => item.status === "uploading").length;
  const completedQueuedCount = queuedFiles.filter((item) => item.status === "uploaded").length;
  const lightboxImages = useMemo(
    () => messages.flatMap((message) => message.attachments
      .filter((attachment) => isImageAttachment(attachment) && resolvedImageUrls[attachment.id])
      .map((attachment) => ({
        id: attachment.id,
        previewSrc: resolvedImageUrls[attachment.id],
        name: attachment.name,
        createdAt: message.createdAt,
        authorName: message.author.displayName,
        attachment
      }))),
    [messages, resolvedImageUrls]
  );
  const activeLightboxIndex = lightboxImages.findIndex((item) => item.id === activeLightboxImageId);
  const activeLightboxImage = activeLightboxIndex >= 0 ? lightboxImages[activeLightboxIndex] : null;

  function openLightbox(imageId) {
    if (!imageId) {
      return;
    }
    setActiveLightboxImageId(imageId);
  }

  function navigateLightbox(offset) {
    if (!lightboxImages.length) {
      return;
    }
    const currentIndex = activeLightboxIndex >= 0 ? activeLightboxIndex : 0;
    const nextIndex = (currentIndex + offset + lightboxImages.length) % lightboxImages.length;
    setActiveLightboxImageId(lightboxImages[nextIndex]?.id || "");
  }

  function openMessageContextMenu(event, message) {
    event.preventDefault();
    setContextMenuState({
      x: event.clientX,
      y: event.clientY,
      message
    });
  }

  function renderMessageActions(message, variant = "toolbar") {
    const imageAttachment = message.attachments.find((attachment) => isImageAttachment(attachment) && resolvedImageUrls[attachment.id]);
    const videoAttachment = message.attachments.find((attachment) => isVideoAttachment(attachment));
    const hasCopyable = Boolean(message.text || message.attachments.length);
    const iconOnly = variant === "toolbar";
    const canViewLog = isCompletedAiChatBotMessage(message);
    return (
      <>
        {hasCopyable ? (
          <button
            type="button"
            className={`chatMessageActionButton${variant === "menu" ? " menu" : ""}`}
            onClick={() => {
              copyTextToClipboard(buildMessageClipboardText(message), "已复制消息内容");
              setContextMenuState(null);
            }}
            aria-label="复制消息"
            title="复制消息"
          >
            <CopyRegular />
            {iconOnly ? null : <span>复制消息</span>}
          </button>
        ) : null}
        {imageAttachment ? (
          <button
            type="button"
            className={`chatMessageActionButton${variant === "menu" ? " menu" : ""}`}
            onClick={() => {
              openLightbox(imageAttachment.id);
              setContextMenuState(null);
            }}
            aria-label="查看图片"
            title="查看图片"
          >
            <ImageRegular />
            {iconOnly ? null : <span>{variant === "menu" ? "查看图片" : "查看"}</span>}
          </button>
        ) : null}
        {imageAttachment && variant === "menu" ? (
          <button
            type="button"
            className="chatMessageActionButton menu"
            onClick={() => {
              addImageAttachmentToCustomEmoji(imageAttachment);
              setContextMenuState(null);
            }}
          >
            <ArrowUploadRegular />
            <span>加入表情</span>
          </button>
        ) : null}
        {variant === "menu" && message.attachments.length ? (
          <button
            type="button"
            className="chatMessageActionButton menu"
            onClick={() => {
              const attachment = message.attachments[0];
              setContextMenuState(null);
              setSaveToLibraryDraft({
                attachment,
                folderPath: normalizeFolderPath("chat-saved")
              });
            }}
          >
            <ArrowUploadRegular />
            <span>转存到资源列表</span>
          </button>
        ) : null}
        {videoAttachment ? (
          <button
            type="button"
            className={`chatMessageActionButton${variant === "menu" ? " menu" : ""}`}
            onClick={() => {
              openVideoAttachment(videoAttachment);
              setContextMenuState(null);
            }}
            aria-label="预览视频"
            title="预览视频"
          >
            <VideoRegular />
            {iconOnly ? null : <span>{variant === "menu" ? "预览视频" : "视频"}</span>}
          </button>
        ) : null}
        {canViewLog ? (
          <button
            type="button"
            className={`chatMessageActionButton${variant === "menu" ? " menu" : ""}`}
            onClick={() => {
              openBotLogDialog(message).catch(() => {});
              setContextMenuState(null);
            }}
            aria-label="查看日志"
            title="查看日志"
          >
            {iconOnly ? <span className="chatMessageActionGlyph">志</span> : <><span className="chatMessageActionGlyph">志</span><span>查看日志</span></>}
          </button>
        ) : null}
        <button
          type="button"
          className={`chatMessageActionButton${variant === "menu" ? " menu" : ""}`}
          onClick={() => {
            insertQuoteIntoDraft([message]);
          }}
          aria-label="回复这条"
          title="回复这条"
        >
          <SendRegular />
          {iconOnly ? null : <span>{variant === "menu" ? "回复这条" : "回复"}</span>}
        </button>
        {variant === "menu" ? (
          <>
            <button
              type="button"
              className="chatMessageActionButton menu"
              onClick={() => {
                copyTextToClipboard(message.createdAt || "", "已复制时间戳");
                setContextMenuState(null);
              }}
            >
              <CopyRegular />
              <span>复制时间戳</span>
            </button>
            <button
              type="button"
              className="chatMessageActionButton menu"
              onClick={() => {
                if (selectionMode && selectedMessageIdSet.has(message.id)) {
                  toggleMessageSelection(message.id);
                } else {
                  enterSelectionMode(message.id);
                }
                setContextMenuState(null);
              }}
            >
              <CopyRegular />
              <span>{selectionMode ? (selectedMessageIdSet.has(message.id) ? "取消选择" : "加入多选") : "开始多选"}</span>
            </button>
          </>
        ) : null}
      </>
    );
  }

  return (
    <section className="workspacePage chatWorkspacePage" onClick={() => {
      setContextMenuState(null);
      setEmojiPanelOpen(false);
      setFilePickerOpen(false);
    }}>
      <div className="chatRoomShell">
        <div className="chatRoomHeader compact">
          <Subtitle1>聊天室</Subtitle1>
          <div className="chatRoomMinimalMeta rightAligned">
            <Badge appearance="outline" color={chatConnectionState === "connected" ? "success" : authToken ? "warning" : "danger"}>
              {chatConnectionState === "connected" ? "聊天已连接" : authToken ? "聊天重连中" : "未登录"}
            </Badge>
            <Badge appearance="outline" color={hostClientId ? "success" : "warning"}>{hostClientId ? "存储在线" : "存储离线"}</Badge>
            <Caption1>今日 {todayMessageCount} 条</Caption1>
            {onlineClients.length > 1 ? (
              <label className="chatNodeSelect" title="新附件保存到这个存储节点">
                <span className="chatNodeLabel">附件存到</span>
                <select value={hostClientId} onChange={(event) => chooseStorageNode(event.target.value)}>
                  {onlineClients.map((item) => <option key={item.id} value={item.id}>{getClientDisplayName(item.id)}</option>)}
                </select>
              </label>
            ) : (
              <Caption1>{hostClientId ? getClientDisplayName(hostClientId) : "文字聊天可用，附件和 Bot 需等待存储终端"}</Caption1>
            )}
          </div>
        </div>

        <div className="chatRoomBody">
          <div className="chatTimelinePanel">
            {selectionMode ? (
              <div className="chatSelectionBar">
                <div>
                  <Caption1>已选择 {selectedMessages.length} 条消息</Caption1>
                  <Text>{selectedMessages.length ? "可批量复制、引用或转发。" : "点左侧圆点开始多选。"}</Text>
                </div>
                <div className="chatSelectionActions">
                  <Button appearance="secondary" onClick={copySelectedMessages} disabled={!selectedMessages.length}>复制所选</Button>
                  <Button appearance="secondary" onClick={() => insertQuoteIntoDraft(selectedMessages)} disabled={!selectedMessages.length}>引用到输入框</Button>
                  <Button appearance="primary" onClick={forwardSelectedMessages} disabled={!selectedMessages.length || sending}>转发到当前会话</Button>
                  <Button appearance="subtle" onClick={clearMessageSelection}>取消</Button>
                </div>
              </div>
            ) : null}
            <div className="chatTimeline" ref={listRef} onScroll={handleScroll}>
              {loadingOlder ? <div className="chatLoadMarker"><Spinner size="tiny" label="正在加载更早记录" /></div> : null}
              {!loadingOlder && hasOlderHistory ? (
                <div className="chatLoadMarker">
                  <Button appearance="subtle" size="small" onClick={() => loadOlderHistory().catch(() => {})}>加载更早消息</Button>
                </div>
              ) : null}
              {!hasOlderHistory && messages.length ? <div className="chatLoadHint">已到更早历史边界</div> : null}
              {loadingToday ? <div className="chatEmptyState"><Spinner label="正在加载今天的聊天记录" /></div> : null}
              {!loadingToday && !messages.length ? (
                <div className="chatEmptyState">
                  <Subtitle1>今天还没有聊天记录</Subtitle1>
                  <Text>文本聊天历史现在由服务器保存；图片、视频和 Bot 仍依赖在线存储终端。</Text>
                  {hasOlderHistory ? <Button appearance="secondary" size="small" onClick={() => loadOlderHistory().catch(() => {})}>尝试加载更早消息</Button> : null}
                </div>
              ) : null}
              {renderedItems.map((item, index) => {
                if (item.type === "day") {
                  return <div key={item.id} className="chatDayDivider"><span>{describeDay(item.dayKey)}</span></div>;
                }
                const message = item.message;
                const mine = message.author.id === currentUser?.id;
                const selected = selectedMessageIdSet.has(message.id);
                // Runs: the next message continues this one's run.
                const joinNext = renderedItems[index + 1]?.compact === true;
                const emojiOnly = !message.card && !message.attachments.length && isEmojiOnly(message.text);
                const sticker = isStickerCard(message.card);
                const arrived = arrivalCutoffRef.current !== null && (Date.parse(message.createdAt) || 0) > arrivalCutoffRef.current;
                return (
                  <div key={item.id} className={`chatMessageRow${mine ? " mine" : ""}${item.compact ? " compact" : ""}${joinNext ? " joinNext" : ""}${message.bot?.botId ? " bot" : ""}${emojiOnly ? " emojiOnly" : ""}${sticker ? " sticker" : ""}${arrived ? " arrive" : ""}`} data-float={emojiOnly && arrived ? Array.from(message.text.trim())[0] : undefined} onContextMenu={(event) => openMessageContextMenu(event, message)}>
                    {selectionMode ? (
                      <div className="chatMessageSelectLane">
                        <button type="button" className={`chatMessageSelectToggle${selected ? " selected" : ""}`} aria-pressed={selected} onClick={() => toggleMessageSelection(message.id)}>
                          {selected ? "✓" : ""}
                        </button>
                      </div>
                    ) : null}
                    <div className="chatMessageRail">
                      {item.compact ? <div className="chatMessageAvatarSpacer" /> : (
                        <AvatarFace
                          className="chatMessageAvatar"
                          displayName={message.author.displayName}
                          avatarUrl={message.author.avatarUrl}
                          avatarClientId={message.author.avatarClientId}
                          avatarPath={message.author.avatarPath}
                          avatarFileId={message.author.avatarFileId}
                          p2p={p2p}
                        />
                      )}
                    </div>
                    <div className={`chatMessageCard${selected ? " selected" : ""}${message.card && !sticker ? " dynamic" : ""}${isActiveStatusCard(message) ? " fxBeam" : ""}`}>
                      <div className={`chatMessageActions ${mine ? "side-left" : "side-right"}`} onClick={(event) => event.stopPropagation()}>
                        {renderMessageActions(message)}
                      </div>
                      <div className={`chatMessageMeta${item.compact ? " compact" : ""}`}>
                        <div className="chatMessageMetaMain">
                          {!item.compact ? <Text>{message.author.displayName}</Text> : null}
                          <Caption1>{formatClockTime(message.createdAt)}</Caption1>
                          {!item.compact ? <Caption1>{formatRelativeTime(message.createdAt)}</Caption1> : null}
                        </div>
                        {message.attachments.length ? <Badge appearance="outline" color="informative">{message.attachments.length} 个附件</Badge> : null}
                      </div>
                      {sticker ? <ChatSticker card={message.card} /> : renderMessageCardBody(message)}
                      {shouldRenderStandaloneMessageText(message) ? <MarkdownBlock className="chatMarkdownBlock chatMessageText" text={message.text} /> : null}
                      {getDisplayAttachments(message).length ? (
                        <div className="chatAttachmentGrid">
                          {getDisplayAttachments(message).map((attachment) => (
                            <div key={attachment.id} className={`chatAttachmentBlock${isImageAttachment(attachment) ? " imageLike" : ""}`}>
                              {isImageAttachment(attachment) ? (
                                <ChatImageAttachmentPreview
                                  attachment={attachment}
                                  p2p={p2p}
                                  onOpenImage={openLightbox}
                                  onResolvedPreview={registerResolvedImage}
                                />
                              ) : isVideoAttachment(attachment) ? (
                                <ChatVideoAttachmentPreview
                                  attachment={attachment}
                                  p2p={p2p}
                                  onOpenVideo={openVideoAttachment}
                                  onResolvedPreview={registerResolvedImage}
                                />
                              ) : (
                                <div className="chatAttachmentTile">
                                  <div className="chatAttachmentPlaceholder">暂不支持预览</div>
                                </div>
                              )}
                              <div className="chatAttachmentMeta">
                                <Text>{attachment.name}</Text>
                                <Caption1>{formatBytes(attachment.size)}{isLargeChatMediaAttachment(attachment) ? " · 延迟加载" : ""}</Caption1>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <aside className="chatSignalPanel" aria-label="聊天室连接概况">
            <h3>聊天概况</h3>
            <div className="chatSignalReadout"><span>聊天链路</span><strong>{chatConnectionState === "connected" ? "已连接" : "重连中"}</strong></div>
            <div className="chatSignalReadout"><span>今日消息</span><strong>{todayMessageCount}</strong></div>
            <div className="chatSignalReadout"><span>工作助手</span><strong>{botCatalog.length}</strong></div>
            <div className="chatSignalHost"><span className="chatSignalHostLabel">附件存储</span><span>{hostClientId ? getClientDisplayName(hostClientId) : "等待存储节点"}</span>{botClientId && botClientId !== hostClientId ? <><span className="chatSignalHostLabel">Bot 节点</span><span>{getClientDisplayName(botClientId)}</span></> : null}</div>
            <div className="chatSignalArtwork"><EquipmentVisual kind="chat"/></div>
          </aside>
        </div>

        <div
          className={`chatComposerBar${dragActive ? " dragActive" : ""}`}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="chatComposerMain">
            <div className="chatComposerPanel">
              <div className="chatComposerInputWrap" ref={composerInputWrapRef}>
                {dragActive ? <div className="chatDropOverlay">释放鼠标即可加入图片 / 视频</div> : null}
                <textarea
                  ref={composerInputRef}
                  className="chatComposerInput"
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setComposerCursor(Number.isFinite(event.target.selectionStart) ? event.target.selectionStart : event.target.value.length);
                  }}
                  onKeyDown={handleComposerKeyDown}
                  onSelect={(event) => setComposerCursor(Number.isFinite(event.target.selectionStart) ? event.target.selectionStart : draft.length)}
                  onClick={(event) => setComposerCursor(Number.isFinite(event.target.selectionStart) ? event.target.selectionStart : draft.length)}
                  onPaste={handlePaste}
                  placeholder="Enter 发送，Shift+Enter 换行，也可直接粘贴截图或把图片视频拖到这里"
                  rows={3}
                  // Read-only, not disabled, while a message goes: a disabled
                  // box loses the cursor, and the next message waits on a click.
                  readOnly={sending}
                  disabled={!authToken}
                />
                {queuedFiles.length ? (
                  <div className="chatComposerQueueDock">
                    <div className="chatComposerQueueDockHeader">
                      <div>
                        <Caption1>附件 {queuedFiles.length}</Caption1>
                      </div>
                      <div className="chatComposerSideActions">
                        <Badge appearance="outline" color="informative">待发送</Badge>
                        <Button appearance="subtle" size="small" onClick={() => setQueueExpanded((prev) => !prev)}>
                          {queueExpanded ? "收起" : "展开"}
                        </Button>
                      </div>
                    </div>
                    {queueExpanded ? (
                      <div className="chatQueuedFilesGrid docked">
                        {queuedFiles.map((asset) => (
                          <div key={asset.id} className={`chatQueuedCard ${asset.kind === "file-ref" ? "ready" : asset.status}`}>
                            <div className={`chatQueuedVisual${asset.kind === "file-ref" ? " fileRef" : ""}`}>
                              {asset.kind === "file-ref" ? (
                                <div className="chatQueuedRefIcon">
                                  {String(asset.uploadedAttachment?.mimeType || "").startsWith("video/") ? <VideoRegular /> : String(asset.uploadedAttachment?.mimeType || "").startsWith("image/") ? <ImageRegular /> : String(asset.uploadedAttachment?.mimeType || "").startsWith("audio/") ? <MusicNote2Regular /> : <DocumentRegular />}
                                </div>
                              ) : (
                                <ChatQueuedPreview asset={asset} />
                              )}
                              <button type="button" className="iconActionButton chatQueuedRemove" aria-label="移除附件" onClick={() => removeQueuedFile(asset.id)} disabled={asset.status === "uploading" || sending}>
                                <DismissRegular />
                              </button>
                              <div className={`chatQueuedStatusPill ${asset.kind === "file-ref" ? "ready" : asset.status}`}>
                                {asset.kind === "file-ref" ? "NAS 引用" : null}
                                {asset.kind !== "file-ref" && asset.status === "uploading" ? `上传中 ${asset.progress}%` : null}
                                {asset.kind !== "file-ref" && asset.status === "uploaded" ? "已上传" : null}
                                {asset.kind !== "file-ref" && asset.status === "failed" ? "上传失败" : null}
                                {asset.kind !== "file-ref" && asset.status === "queued" ? "待发送" : null}
                              </div>
                            </div>
                            <div className="chatQueuedMeta">
                              <div className="chatQueuedMetaMain">
                                <Text>{asset.kind === "file-ref" ? (asset.nasFile?.name || asset.uploadedAttachment?.name || "文件引用") : asset.file.name}</Text>
                                <Caption1>{formatBytes(asset.kind === "file-ref" ? (asset.uploadedAttachment?.size || 0) : asset.file.size)}</Caption1>
                              </div>
                              <div className="chatQueuedMetaActions">
                                {asset.kind !== "file-ref" && asset.status === "failed" ? <Button appearance="subtle" size="small" icon={<ArrowClockwiseRegular />} onClick={() => retryQueuedFile(asset.id)} disabled={sending}>重试</Button> : null}
                                {asset.kind === "file-ref" ? (
                                  <Badge appearance="outline" color="brand">引用</Badge>
                                ) : (
                                  <Badge appearance="outline" color={asset.kind === "video" ? "informative" : "success"}>{asset.kind === "video" ? "视频" : "图片"}</Badge>
                                )}
                              </div>
                            </div>
                            {asset.kind !== "file-ref" ? (
                              <div className="chatQueuedProgressTrack" aria-hidden="true">
                                <span className={`chatQueuedProgressBar ${asset.status}`} style={{ width: `${asset.status === "uploaded" ? 100 : asset.status === "uploading" ? asset.progress : asset.status === "failed" ? 100 : 0}%` }} />
                              </div>
                            ) : null}
                            {asset.error ? <Caption1 className="chatQueuedErrorText">{asset.error}</Caption1> : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="chatComposerPanelActions">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  hidden
                  onChange={handlePickFiles}
                />
                <input
                  ref={customEmojiInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={handleCustomEmojiUpload}
                />
                <div className="chatEmojiTriggerWrap" ref={emojiTriggerRef}>
                  <Button
                    className="chatComposerIconButton"
                    appearance={emojiPanelOpen ? "primary" : "secondary"}
                    size="small"
                    onClick={(event) => {
                      event.stopPropagation();
                      setEmojiPanelOpen((prev) => !prev);
                    }}
                    aria-label="表情"
                    title="表情"
                    disabled={!authToken || sending}
                  >
                    😀
                  </Button>
                </div>
                <div className="chatBotTriggerWrap" ref={botTriggerRef}>
                  <Button
                    className={`chatComposerBotButton${botTooltipOpen ? " active" : ""}`}
                    appearance="secondary"
                    size="small"
                    onMouseEnter={openBotTooltip}
                    onMouseLeave={scheduleCloseBotTooltip}
                    onFocus={openBotTooltip}
                    onBlur={scheduleCloseBotTooltip}
                    disabled={!botClientId || sending}
                    title="查看当前存储终端支持的 bot"
                  >
                    <span className="chatComposerBotButtonLabel">Bots</span>
                    <span className="chatComposerBotButtonCount">{loadingBotCatalog ? "..." : botCatalog.length || 0}</span>
                  </Button>
                </div>
                {onlineClients.length > 1 ? (
                  <label className="chatNodeSelect compact" title="执行 bot 命令的节点">
                    <span className="chatNodeLabel">Bot 运行在</span>
                    <select value={botClientId === preferredBotNodeId ? botClientId : ""} onChange={(event) => chooseBotNode(event.target.value)} disabled={sending}>
                      <option value="">跟随存储节点</option>
                      {onlineClients.map((item) => <option key={item.id} value={item.id}>{getClientDisplayName(item.id)}</option>)}
                    </select>
                  </label>
                ) : null}
                <div ref={filePickerTriggerRef}>
                  <Button
                    className="chatComposerIconButton"
                    appearance={filePickerOpen ? "primary" : "secondary"}
                    size="small"
                    icon={<FolderOpenRegular />}
                    aria-label="引用 NAS 文件"
                    title="引用 NAS 文件"
                    onClick={(event) => {
                      event.stopPropagation();
                      setFilePickerOpen((prev) => !prev);
                      setFilePickerQuery("");
                    }}
                    disabled={!nasFiles?.length || sending}
                  />
                </div>
                <Button className="chatComposerIconButton" appearance="secondary" size="small" icon={<ArrowUploadRegular />} aria-label="添加媒体" title="添加媒体" onClick={() => fileInputRef.current?.click()} disabled={!hostClientId || sending} />
                <Button className={`chatComposerIconButton send${draft.trim() || queuedFiles.length ? " ready" : ""}`} appearance="primary" size="small" icon={<SendRegular />} aria-label={sending ? "发送中" : "发送消息"} title={sending ? "发送中" : "发送消息"} onMouseDown={(event) => event.preventDefault()} onClick={handleSend} disabled={!authToken || sending} />
              </div>

              <div className="chatComposerToolbar compact">
                <div className="chatComposerActions">
                  {uploadingQueuedCount ? <Badge appearance="outline" color="informative">上传中 {uploadingQueuedCount}</Badge> : null}
                  {completedQueuedCount ? <Badge appearance="outline" color="success">已完成 {completedQueuedCount}</Badge> : null}
                  {failedQueuedCount ? <Badge appearance="outline" color="danger">失败 {failedQueuedCount}</Badge> : null}
                  {failedQueuedCount ? <Button appearance="subtle" icon={<ArrowClockwiseRegular />} onClick={retryFailedQueuedFiles} disabled={sending}>重试失败项</Button> : null}
                  {queuedFiles.length ? <Button appearance="subtle" onClick={clearQueuedFiles} disabled={sending}>清空附件</Button> : null}
                </div>
              </div>
              {composerError ? <div className="chatComposerError">{composerError}</div> : null}
            </div>
          </div>
        </div>
        {contextMenuState && typeof document !== "undefined" ? createPortal(
          <div
            ref={contextMenuRef}
            className="chatContextMenu"
            style={contextMenuStyle}
            role="menu"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            {renderMessageActions(contextMenuState.message, "menu")}
          </div>,
          document.body
        ) : null}
        {emojiPanelOpen && typeof document !== "undefined" ? createPortal(
          <div ref={emojiPopupRef} className="chatEmojiPopup chatPickerPopup" style={emojiPopupStyle} onClick={(event) => event.stopPropagation()}>
            <ChatEmojiPanel
              tab={pickerTab}
              onTabChange={setPickerTab}
              emojiSections={emojiSections}
              onPickEmoji={handleEmojiPick}
              recentStickers={recentStickers}
              onSendSticker={sendSticker}
              customEmojis={customEmojis}
              onSendCustom={sendCustomEmoji}
              onRemoveCustom={removeCustomEmoji}
              onUploadCustom={() => customEmojiInputRef.current?.click()}
              canUploadCustom={!sending && customEmojis.length < CHAT_CUSTOM_EMOJI_MAX_ITEMS}
              busy={sending}
            />
          </div>,
          document.body
        ) : null}
        {botTooltipOpen && typeof document !== "undefined" ? createPortal(
          <div
            ref={botTooltipRef}
            className="chatBotTooltipPopup"
            style={botTooltipStyle}
            onClick={(event) => event.stopPropagation()}
            onMouseEnter={openBotTooltip}
            onMouseLeave={scheduleCloseBotTooltip}
          >
            <div className="chatBotTooltipHeader">
              <div className="chatBotTooltipHeaderMain">
                <div className="chatBotTooltipHeaderTopline">
                  <Text>可用助手</Text>
                </div>
                <Caption1>{loadingBotCatalog ? "正在读取当前存储终端的助手目录" : botClientId ? `来自 ${getClientDisplayName(botClientId)}，点击命令可直接填入输入框` : "Bot 功能依赖在线存储终端"}</Caption1>
              </div>
            </div>
            {botCatalog.length ? (
              <div className="chatBotTooltipList">
                {botCatalog.map((bot) => {
                  const localized = getLocalizedBotMeta(bot);
                  const exampleCommands = getBotExampleCommands(bot);
                  const aliases = (Array.isArray(bot.aliases) ? bot.aliases : [])
                    .map((item) => String(item || "").trim().replace(/^@+/, ""))
                    .filter(Boolean);
                  const primaryAlias = aliases[0] || String(bot.botId || "").split(".")[0] || String(bot.botId || "");
                  const secondaryAliases = aliases.slice(1);
                  return (
                    <div key={bot.botId} className="chatBotTooltipCard">
                      <div className="chatBotTooltipCardHeader">
                        <div className="chatBotTooltipCardIdentity">
                          <div className="chatBotTooltipAliasPill">@{primaryAlias}</div>
                          <div className="chatBotTooltipCardTitleBlock">
                            <Text>{localized.displayName}</Text>
                            <Caption1>{localized.description || bot.botId}</Caption1>
                          </div>
                        </div>
                      </div>
                      {secondaryAliases.length ? (
                        <div className="chatBotTooltipAliasRow">
                          <Caption1>别名</Caption1>
                          <div className="chatBotTooltipAliasList">
                            {secondaryAliases.map((alias) => <span key={`${bot.botId}:${alias}`}>@{alias}</span>)}
                          </div>
                        </div>
                      ) : null}
                      <div className="chatBotTooltipExamples">
                        {exampleCommands.map((command) => (
                          <button
                            key={`${bot.botId}:${command}`}
                            type="button"
                            className="chatBotExampleChip"
                            onClick={() => {
                              applyBotDraft(command);
                              setBotTooltipOpen(false);
                            }}
                            disabled={!hostClientId || sending}
                          >
                            {command}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="chatBotEmptyHint">
                <Caption1>{hostClientId ? "当前终端尚未返回 bot catalog，或 bot 运行时尚未初始化。" : "文字聊天已可用；待存储终端上线后再读取 bot catalog。"}</Caption1>
              </div>
            )}
          </div>,
          document.body
        ) : null}
        {filePickerOpen && typeof document !== "undefined" ? createPortal(
          <div ref={filePickerRef} className="chatFilePickerPopup" style={filePickerStyle} onClick={(event) => event.stopPropagation()}>
            <div className="chatFilePickerHeader">
              <input
                type="text"
                className="chatFilePickerSearch"
                placeholder="搜索文件名..."
                value={filePickerQuery}
                onChange={(event) => setFilePickerQuery(event.target.value)}
                autoFocus
              />
            </div>
            <div className="chatFilePickerList">
              {filePickerResults.length ? filePickerResults.map((file) => {
                const mime = String(file.mimeType || "");
                return (
                  <button key={file.id} type="button" className="chatFilePickerItem" onClick={() => addFileReference(file)}>
                    <div className="chatFilePickerItemIcon">
                      {mime.startsWith("video/") ? <VideoRegular /> : mime.startsWith("image/") ? <ImageRegular /> : mime.startsWith("audio/") ? <MusicNote2Regular /> : <DocumentRegular />}
                    </div>
                    <FilePickerItemThumb file={file} p2p={p2p} />
                    <div className="chatFilePickerItemMeta">
                      <Text className="chatFilePickerItemName" title={file.name}>{file.name}</Text>
                      <Caption1>{formatBytes(file.size)}{file.path ? ` · ${file.path}` : ""}</Caption1>
                    </div>
                  </button>
                );
              }) : (
                <div className="chatFilePickerEmpty">
                  <Caption1>{filePickerQuery ? "未找到匹配文件" : nasFiles?.length ? "输入关键字搜索文件" : "暂无文件"}</Caption1>
                </div>
              )}
            </div>
          </div>,
          document.body
        ) : null}
        {botMentionOpen && typeof document !== "undefined" ? createPortal(
          <div
            ref={botMentionRef}
            className="chatBotMentionPopup"
            style={botMentionStyle}
            onMouseDown={(event) => event.preventDefault()}
          >
            <div className="chatBotMentionList" role="listbox" aria-label="Bot 候选">
              {botMentionSuggestions.map((item, index) => (
                <button
                  key={item.key}
                  type="button"
                  role="option"
                  aria-selected={index === activeBotMentionIndex}
                  className={`chatBotMentionOption${index === activeBotMentionIndex ? " active" : ""}`}
                  onMouseEnter={() => setActiveBotMentionIndex(index)}
                  onClick={() => applyBotMentionSuggestion(item)}
                >
                  <div className="chatBotMentionMeta">
                    <div className="chatBotMentionAliasRow">
                      <Text>@{item.alias}</Text>
                      <Caption1>{item.displayName}</Caption1>
                    </div>
                    <Caption1>{item.aliases.length > 1 ? `别名: ${item.aliases.slice(1).map((alias) => `@${alias}`).join(" ")}` : (item.description || item.botId)}</Caption1>
                  </div>
                </button>
              ))}
            </div>
          </div>,
          document.body
        ) : null}
        {/* The chat slab is frosted glass (backdrop-filter), which would trap a
            fixed overlay inside it, so these three dialogs render on <body>. */}
        {activeLightboxImage && typeof document !== "undefined" ? createPortal(
          <div className="overlay chatLightboxOverlay" onClick={() => setActiveLightboxImageId("") }>
            <div className="modalWindow chatLightboxModal" onClick={(event) => event.stopPropagation()}>
              <div className="chatLightboxTopBar">
                <div>
                  <Subtitle1>{activeLightboxImage.name}</Subtitle1>
                  <Caption1>{activeLightboxImage.authorName} · {formatRelativeTime(activeLightboxImage.createdAt)}</Caption1>
                </div>
                <div className="chatLightboxActions">
                  <Button appearance="secondary" onClick={() => navigateLightbox(-1)} disabled={lightboxImages.length <= 1}>上一张</Button>
                  <Button appearance="secondary" onClick={() => navigateLightbox(1)} disabled={lightboxImages.length <= 1}>下一张</Button>
                  <Button appearance="primary" onClick={() => setActiveLightboxImageId("")}>关闭</Button>
                </div>
              </div>
              <div className="chatLightboxBody">
                <button type="button" className="chatLightboxNav prev" onClick={() => navigateLightbox(-1)} disabled={lightboxImages.length <= 1}>上一张</button>
                <div className="chatLightboxStage">
                  <ChatLightboxImageStage attachment={activeLightboxImage.attachment} p2p={p2p} />
                </div>
                <button type="button" className="chatLightboxNav next" onClick={() => navigateLightbox(1)} disabled={lightboxImages.length <= 1}>下一张</button>
              </div>
              <div className="chatLightboxThumbStrip">
                {lightboxImages.map((image) => (
                  <button key={image.id} type="button" className={`chatLightboxThumb${image.id === activeLightboxImageId ? " active" : ""}`} onClick={() => setActiveLightboxImageId(image.id)}>
                    <img src={image.previewSrc} alt={image.name} />
                  </button>
                ))}
              </div>
              <div className="chatLightboxFooter">
                <Caption1>{activeLightboxIndex + 1} / {lightboxImages.length}</Caption1>
                <Caption1>支持键盘左右切换、Esc 关闭，也可点缩略图切图</Caption1>
              </div>
            </div>
          </div>,
          document.body
        ) : null}
        {saveToLibraryDraft && typeof document !== "undefined" ? createPortal(
          <div className="overlay drawerOverlay" onClick={() => !savingToLibrary && setSaveToLibraryDraft(null)}>
            <div className="modalWindow chatSaveDialog" onClick={(event) => event.stopPropagation()}>
              <div className="chatSaveDialogHeader">
                <div>
                  <Subtitle1>转存到资源列表</Subtitle1>
                  <Caption1>{saveToLibraryDraft.attachment?.name || "附件"}</Caption1>
                </div>
                <Button size="small" onClick={() => setSaveToLibraryDraft(null)} disabled={savingToLibrary}>关闭</Button>
              </div>
              <div className="chatSaveDialogBody">
                <label className="chatSaveField">
                  <Caption1>目录</Caption1>
                  <input
                    className="chatSaveInput"
                    value={saveToLibraryDraft.folderPath || ""}
                    onChange={(event) => setSaveToLibraryDraft((prev) => ({ ...prev, folderPath: normalizeFolderPath(event.target.value) }))}
                    placeholder="例如 media/chat 或 stickers"
                    disabled={savingToLibrary}
                  />
                </label>
              </div>
              <div className="chatSaveDialogActions">
                <Button appearance="secondary" onClick={() => setSaveToLibraryDraft(null)} disabled={savingToLibrary}>取消</Button>
                <Button
                  appearance="primary"
                  disabled={savingToLibrary}
                  onClick={async () => {
                    if (!saveToLibraryDraft?.attachment) {
                      return;
                    }
                    setSavingToLibrary(true);
                    try {
                      await saveChatAttachmentToLibrary?.(saveToLibraryDraft.attachment, {
                        preferredName: saveToLibraryDraft.preferredName || saveToLibraryDraft.attachment.name,
                        preferredFolderPath: normalizeFolderPath(saveToLibraryDraft.folderPath || "chat-saved")
                      });
                      setSaveToLibraryDraft(null);
                    } finally {
                      setSavingToLibrary(false);
                    }
                  }}
                >
                  {savingToLibrary ? "转存中" : "确认转存"}
                </Button>
              </div>
            </div>
          </div>,
          document.body
        ) : null}
        {botLogDialog.open && typeof document !== "undefined" ? createPortal(
          <div className="overlay drawerOverlay" onClick={closeBotLogDialog}>
            <div className="modalWindow chatBotLogDialog" onClick={(event) => event.stopPropagation()}>
              <div className="chatSaveDialogHeader chatBotLogDialogHeader">
                <div>
                  <Subtitle1>{botLogDialog.title || "AI Chat 日志"}</Subtitle1>
                  <Caption1>{botLogDialog.loading ? "正在读取日志" : botLogDialog.truncated ? "日志内容过长，当前仅展示尾部片段" : "包含任务概览、agent trace、子任务和原始日志"}</Caption1>
                </div>
                <Button size="small" onClick={closeBotLogDialog}>关闭</Button>
              </div>
              <div className="chatBotLogDialogBody">
                {botLogDialog.loading ? <Spinner label="正在读取日志..." /> : null}
                {!botLogDialog.loading && botLogDialog.error ? <div className="chatComposerError">{botLogDialog.error}</div> : null}
                {!botLogDialog.loading && !botLogDialog.error ? (
                  <>
                    {botLogDialog.summaryText ? (
                      <section className="chatBotLogSection">
                        <Caption1>任务概览</Caption1>
                        <pre className="chatBotLogMiniPre">{botLogDialog.summaryText}</pre>
                      </section>
                    ) : null}
                    {botLogDialog.pendingConfirmation ? (
                      <section className="chatBotLogSection chatBotConfirmationPanel">
                        <div className="chatBotConfirmationHeader">
                          <div>
                            <Caption1>待确认操作</Caption1>
                            <Text>{String(botLogDialog.pendingConfirmation?.tool || botLogDialog.pendingConfirmation?.confirmation?.operation || "tool")}</Text>
                          </div>
                          <div className="chatBotConfirmationActions">
                            <Button
                              size="small"
                              appearance="secondary"
                              icon={<CopyRegular />}
                              onClick={() => copyTextToClipboard(
                                safeStringifyCompact(botLogDialog.pendingConfirmation?.confirmInput || {}, 2000),
                                "已复制确认参数"
                              )}
                            >
                              复制参数
                            </Button>
                            <Button
                              size="small"
                              appearance="secondary"
                              onClick={() => copyTextToClipboard("@ai 确认，继续执行", "已复制确认回复")}
                            >
                              复制确认回复
                            </Button>
                          </div>
                        </div>
                        <pre className="chatBotLogMiniPre">{formatPendingConfirmationText(botLogDialog.pendingConfirmation)}</pre>
                      </section>
                    ) : null}
                    {Array.isArray(botLogDialog.childJobs) && botLogDialog.childJobs.length ? (
                      <section className="chatBotLogSection">
                        <Caption1>子任务</Caption1>
                        <div className="chatBotChildJobList">
                          {botLogDialog.childJobs.map((job) => {
                            const status = String(job.status || "unknown").toLowerCase();
                            const retryable = ["failed", "cancelled"].includes(status);
                            return (
                              <div key={job.jobId} className={`chatBotChildJob status-${status}`}>
                                <div className="chatBotChildJobMain">
                                  <Text>{job.botId || "bot"}</Text>
                                  <Caption1>{String(job.jobId || "").slice(0, 12)} · {formatBotStatusText(job.status, job.phase)}{job.phase ? ` · ${job.phase}` : ""}</Caption1>
                                </div>
                                {job.error?.message ? <Caption1 className="chatBotChildJobError">{job.error.message}</Caption1> : null}
                                <div className="chatBotChildJobActions">
                                  <Button
                                    size="small"
                                    appearance="secondary"
                                    onClick={() => openChildBotLog(job).catch((error) => setMessage?.(error?.message || "读取子任务日志失败", "error"))}
                                  >
                                    日志
                                  </Button>
                                  {retryable ? (
                                    <Button
                                      size="small"
                                      appearance="secondary"
                                      onClick={() => retryChildBotJob(job).catch((error) => setMessage?.(error?.message || "重试子任务失败", "error"))}
                                    >
                                      重试
                                    </Button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    ) : null}
                    {botLogDialog.traceText ? (
                      <section className="chatBotLogSection">
                        <Caption1>Agent Trace</Caption1>
                        <pre className="chatBotLogMiniPre">{botLogDialog.traceText}</pre>
                      </section>
                    ) : null}
                    <section className="chatBotLogSection">
                      <Caption1>原始日志</Caption1>
                      <pre className="chatBotLogPre">{botLogDialog.content || "暂无日志内容"}</pre>
                    </section>
                  </>
                ) : null}
              </div>
            </div>
          </div>,
          document.body
        ) : null}
      </div>
    </section>
  );
}
