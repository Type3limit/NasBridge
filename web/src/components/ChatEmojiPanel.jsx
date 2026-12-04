import { useEffect, useMemo, useRef, useState } from "react";
import { AddRegular, DismissRegular, SearchRegular, StarRegular } from "@fluentui/react-icons";
import { STICKER_MOODS, STICKER_PACKS, filterStickers, unpackStickerPack } from "./stickers";

const STICKER_PAGE = 48;

// A pack's index loads the first time its tab opens and is kept for the page's life.
const loadedPacks = new Map();
const loadingPacks = new Map();
function loadPack(pack) {
  if (!loadingPacks.has(pack.id)) {
    loadingPacks.set(pack.id, pack.load()
      .then((data) => {
        const stickers = unpackStickerPack(pack, data);
        loadedPacks.set(pack.id, stickers);
        return stickers;
      })
      .catch((error) => {
        loadingPacks.delete(pack.id);
        throw error;
      }));
  }
  return loadingPacks.get(pack.id);
}

function usePack(pack) {
  const [state, setState] = useState(() => ({ stickers: loadedPacks.get(pack.id) || null, failed: false }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (loadedPacks.has(pack.id)) {
      setState({ stickers: loadedPacks.get(pack.id), failed: false });
      return undefined;
    }
    let live = true;
    setState({ stickers: null, failed: false });
    loadPack(pack).then(
      (stickers) => live && setState({ stickers, failed: false }),
      () => live && setState({ stickers: null, failed: true })
    );
    return () => {
      live = false;
    };
  }, [pack, attempt]);
  return { ...state, retry: () => setAttempt((count) => count + 1) };
}

function EmojiTab({ sections, onPick }) {
  return (
    <div className="chatPickerScroll">
      {sections.map((section) => (section.emojis.length ? (
        <section key={section.key} className="chatPickerSection">
          <h3 className="chatPickerSectionTitle">{section.label}</h3>
          <div className="chatPickerEmojis">
            {section.emojis.map((emoji) => (
              <button key={emoji} type="button" className="chatPickerEmoji" onClick={() => onPick(emoji)} aria-label={emoji}>
                {emoji}
              </button>
            ))}
          </div>
        </section>
      ) : null))}
    </div>
  );
}

// A sticker whose picture does not load shows its caption instead.
function StickerButton({ src, title, onClick, disabled }) {
  const [broken, setBroken] = useState(false);
  return (
    <button type="button" className={`chatPickerSticker${broken ? " broken" : ""}`} title={title} onClick={onClick} disabled={disabled}>
      {broken
        ? <span>{title}</span>
        : <img src={src} alt={title} loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable="false" onError={() => setBroken(true)} />}
    </button>
  );
}

// Grows a page at a time as the end of the list scrolls into view.
function StickerGrid({ pack, stickers, onSend, busy }) {
  const [limit, setLimit] = useState(STICKER_PAGE);
  const scrollRef = useRef(null);
  const endRef = useRef(null);
  useEffect(() => {
    setLimit(STICKER_PAGE);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [stickers]);
  useEffect(() => {
    const end = endRef.current;
    if (!end || limit >= stickers.length || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setLimit((count) => count + STICKER_PAGE);
      }
    }, { root: scrollRef.current, rootMargin: "320px 0px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [limit, stickers.length]);
  return (
    <div ref={scrollRef} className="chatPickerScroll">
      <div className="chatPickerStickers">
        {stickers.slice(0, limit).map((sticker) => (
          <StickerButton key={sticker.id} src={pack.imageUrl(sticker.id)} title={sticker.title} disabled={busy} onClick={() => onSend(pack, sticker)} />
        ))}
      </div>
      {limit < stickers.length ? <div ref={endRef} className="chatPickerMore">还有 {stickers.length - limit} 个</div> : null}
    </div>
  );
}

function StickerTab({ pack, recent, onSend, busy }) {
  const { stickers, failed, retry } = usePack(pack);
  const recentHere = useMemo(() => recent.filter((item) => item.pack === pack.id), [recent, pack.id]);
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState(() => (recentHere.length ? "recent" : "all"));
  const chipsRef = useRef(null);
  const searching = query.trim().length > 0;
  // A mouse wheel turns the chip row sideways.
  useEffect(() => {
    const row = chipsRef.current;
    if (!row) {
      return undefined;
    }
    const handleWheel = (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || row.scrollWidth <= row.clientWidth) {
        return;
      }
      row.scrollLeft += event.deltaY;
      event.preventDefault();
    };
    row.addEventListener("wheel", handleWheel, { passive: false });
    return () => row.removeEventListener("wheel", handleWheel);
  }, []);
  const shown = useMemo(() => {
    if (chip === "recent" && !searching) {
      return recentHere.map((item) => ({ id: item.id, title: item.title }));
    }
    const mood = STICKER_MOODS.find((item) => item.key === chip) || null;
    return filterStickers(stickers || [], { query, mood });
  }, [chip, searching, recentHere, stickers, query]);
  const chips = [
    ...(recentHere.length ? [{ key: "recent", label: "最近" }] : []),
    { key: "all", label: "全部" },
    ...STICKER_MOODS
  ];
  let body;
  if (chip === "recent" && !searching) {
    body = <StickerGrid pack={pack} stickers={shown} onSend={onSend} busy={busy} />;
  } else if (failed) {
    body = <div className="chatPickerEmpty">表情列表没有加载出来<button type="button" onClick={retry}>重试</button></div>;
  } else if (!stickers) {
    body = <div className="chatPickerEmpty">正在加载表情…</div>;
  } else if (!shown.length) {
    body = <div className="chatPickerEmpty">{searching ? `没有找到“${query.trim()}”相关的表情` : "这一类还没有表情"}</div>;
  } else {
    body = <StickerGrid pack={pack} stickers={shown} onSend={onSend} busy={busy} />;
  }
  return (
    <>
      <div className="chatPickerFilters">
        <label className="chatPickerSearch">
          <SearchRegular aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              // A search looks through the whole pack, not just one mood.
              setQuery(event.target.value);
              if (event.target.value.trim() && chip !== "all") {
                setChip("all");
              }
            }}
            placeholder="搜表情：哭、加班、好的…"
            aria-label={`搜索${pack.name}表情`}
          />
          {query ? <button type="button" className="chatPickerClear" onClick={() => setQuery("")} aria-label="清空搜索"><DismissRegular /></button> : null}
        </label>
        <div ref={chipsRef} className="chatPickerChips" role="group" aria-label="表情分类">
          {chips.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`chatPickerChip${chip === item.key ? " active" : ""}`}
              aria-pressed={chip === item.key}
              onClick={() => setChip(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {body}
      <p className="chatPickerCredit" title="仅供聊天使用，版权归原画师">
        来自 <a href={pack.creditUrl} target="_blank" rel="noreferrer">{pack.credit}</a> · 版权归原画师
      </p>
    </>
  );
}

function CustomTab({ items, onSend, onRemove, onUpload, canUpload, busy }) {
  return (
    <div className="chatPickerScroll">
      <div className="chatPickerStickers">
        <button type="button" className="chatPickerSticker add" onClick={onUpload} disabled={!canUpload} title="上传图片作为表情">
          <AddRegular aria-hidden="true" />
          <span>上传</span>
        </button>
        {items.map((item) => (
          <div key={item.id} className="chatPickerCustom">
            <button type="button" className="chatPickerSticker" title={item.name} onClick={() => onSend(item)} disabled={busy}>
              <img src={item.dataUrl} alt={item.name} draggable="false" />
            </button>
            <button type="button" className="chatPickerRemove" aria-label={`移除 ${item.name}`} onClick={() => onRemove(item.id)}>
              <DismissRegular />
            </button>
          </div>
        ))}
      </div>
      <p className="chatPickerHint">
        {items.length ? `已保存 ${items.length} 个，只存在这台设备上。` : "上传图片后可以像贴纸一样一键发送；聊天里的图片也能右键“加入表情”。"}
      </p>
    </div>
  );
}

// The composer's picker: emoji to type, sticker packs and the user's own
// stickers to send, one tab each.
export default function ChatEmojiPanel({
  tab,
  onTabChange,
  emojiSections,
  onPickEmoji,
  recentStickers,
  onSendSticker,
  customEmojis,
  onSendCustom,
  onRemoveCustom,
  onUploadCustom,
  canUploadCustom,
  busy
}) {
  const pack = STICKER_PACKS.find((item) => item.id === tab) || null;
  const current = pack ? pack.id : tab === "custom" ? "custom" : "emoji";
  return (
    <div className="chatPicker">
      <div className="chatPickerTabs" role="tablist" aria-label="表情">
        <button type="button" role="tab" aria-selected={current === "emoji"} className={`chatPickerTab${current === "emoji" ? " active" : ""}`} onClick={() => onTabChange("emoji")}>
          <span className="chatPickerTabGlyph" aria-hidden="true">😀</span>
          <span>表情</span>
        </button>
        {STICKER_PACKS.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={current === item.id} className={`chatPickerTab${current === item.id ? " active" : ""}`} onClick={() => onTabChange(item.id)}>
            <img className="chatPickerTabCover" src={item.imageUrl(item.cover)} alt="" referrerPolicy="no-referrer" draggable="false" />
            <span>{item.name}</span>
          </button>
        ))}
        <button type="button" role="tab" aria-selected={current === "custom"} className={`chatPickerTab${current === "custom" ? " active" : ""}`} onClick={() => onTabChange("custom")}>
          <StarRegular aria-hidden="true" />
          <span>自定义</span>
        </button>
      </div>
      <div className="chatPickerBody" role="tabpanel">
        {current === "emoji" ? <EmojiTab sections={emojiSections} onPick={onPickEmoji} /> : null}
        {pack ? <StickerTab key={pack.id} pack={pack} recent={recentStickers} onSend={onSendSticker} busy={busy} /> : null}
        {current === "custom" ? (
          <CustomTab items={customEmojis} onSend={onSendCustom} onRemove={onRemoveCustom} onUpload={onUploadCustom} canUpload={canUploadCustom} busy={busy} />
        ) : null}
      </div>
    </div>
  );
}
