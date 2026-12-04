import { lazy, Suspense, useMemo, useRef } from "react";
import { ArrowSwapRegular, ChatMultipleRegular, ChevronDownRegular, DocumentRegular, FolderRegular, ImageRegular, MusicNote2Regular, ServerRegular, ShareRegular, VideoClipRegular } from "@fluentui/react-icons";
import MusicCommandBoard from "../components/MusicCommandBoard";
import ContourTerrain from "../fx/ContourTerrain";
import MediaGalaxy from "../fx/MediaGalaxy";
import SlotNumber from "../fx/SlotNumber";
import NodeInstruments from "../fx/InstrumentPanel";
import { LegalLine } from "./ObsidianShell";

const FunFeedBoard = lazy(() => import("../components/FunFeedBoard"));

// Obsidian replaces the line-art equipment drawings with a glass orb holding
// an icon, tinted by kind (styles in obsidian-base.css). The wrapper takes the
// caller's sizing class; the orb stays round inside it.
const EQUIPMENT_ICON = { node: ServerRegular, transfer: ArrowSwapRegular, share: ShareRegular, media: VideoClipRegular, chat: ChatMultipleRegular, archive: FolderRegular };
export function EquipmentVisual({ kind = "archive", className = "" }) {
  const Icon = EQUIPMENT_ICON[kind] || FolderRegular;
  return <span className={`obsOrbWrap ${className}`} aria-hidden="true"><span className={`obsOrb ${kind}`}><Icon /></span></span>;
}

// The page-header artwork strip was retired in the refined layout; pages keep
// calling it so the markup stays put, but it renders nothing now.
export function FieldArtwork() {
  return null;
}

function greeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 5) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 13) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

const NODE_STATE = { online: "在线", disabled: "停用" };

// Command center (Obsidian). Screen 1: the NAS as a galaxy round the greeting
// and a one-line summary: an arm for each storage node, a star for each file,
// the newest pictures and videos riding the arms as discs that open on click.
// Screen 2: the storage terrain as the stage, four serif readouts along its
// foot, the modules as live "stations" below, then the jukebox board and the
// node list. Screen 3: the fun feed.
export function OperationsOverview({ userName = "", tabs = [], onlineCount, clients, files, fileList = [], thumbMap = {}, getThumbKey, shares, uploads, downloads, onUpload, onDiagnostics, onRefresh, onNavigate, onOpen }) {
  const transfers = uploads + downloads;
  const stageRef = useRef(null);
  const toStage = () => stageRef.current?.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  // One hill per storage node; its share of the indexed files sets how wide it spreads.
  const terrainNodes = useMemo(() => {
    const counts = new Map();
    for (const file of fileList) counts.set(file.clientId, (counts.get(file.clientId) || 0) + 1);
    const total = Math.max(1, fileList.length);
    return clients.map(client => ({ id: client.id, name: client.name || client.id, online: client.status === "online", share: (counts.get(client.id) || 0) / total }));
  }, [clients, fileList]);
  // What each module holds right now, under its name on the station chip.
  const station = {
    explorer: `${files} 个文件`,
    chat: onlineCount ? "频道开放" : "等待节点上线",
    terminals: `${onlineCount}/${clients.length} 在线`,
    transfers: transfers ? `${transfers} 个进行中` : "队列空闲",
    shares: `${shares} 个链接`,
    tv: "B站推荐",
    anime: "本季新番"
  };
  const summary = clients.length
    ? `${clients.length}\u00a0个存储节点里有\u00a0${onlineCount}\u00a0个在线，${files}\u00a0个文件已索引${transfers ? `，${transfers}\u00a0个传输正在进行` : ""}。`
    : "还没有存储节点接入。在存储机上启动 storage-client，它的图片和视频会出现在这里。";
  return <section className="obsHome workspacePage">
    <MediaGalaxy files={fileList} clients={clients} thumbMap={thumbMap} getThumbKey={getThumbKey} onOpen={onOpen} cue={<button type="button" className="mvCue" onClick={toStage}>指挥中心<ChevronDownRegular aria-hidden="true"/></button>}>
      <p className="mvGreeting">{userName ? `${greeting()}，${userName}` : greeting()}</p>
      <p className="mvSummary">{summary}</p>
      <div className="mvActions"><button type="button" className="obsAction primary obsLight" onClick={() => onNavigate("explorer")}>浏览文件</button></div>
    </MediaGalaxy>
    <div className="obsHomeStage" ref={stageRef}>
      <ContourTerrain className="obsHomeTerrain" nodes={terrainNodes} onSelect={() => onNavigate("terminals")}/>
      <header className="obsHomeHello">
        <h1>指挥中心</h1>
        <p>{clients.length ? <>每座山是一台存储节点，存的文件越多，山铺得越开。<br/>点山头查看终端状态。</> : "还没有存储节点接入。在存储机上启动 storage-client，它会出现在这片地形上。"}</p>
        <div className="obsHomeActions">
          <button type="button" className="obsAction obsLight" onClick={onDiagnostics}>链路诊断</button>
          <button type="button" className="obsAction obsLight" onClick={onRefresh}>同步索引</button>
          <button type="button" className={`obsAction primary obsLight${uploads ? " fxTrace" : ""}`} onClick={onUpload}>发起上传</button>
        </div>
      </header>
      <dl className="obsReadouts">
        <div><dt>在线节点</dt><dd className="obsSerif"><SlotNumber value={onlineCount}/><small>/{clients.length}</small></dd></div>
        <div><dt>索引文件</dt><dd className="obsSerif"><SlotNumber value={files}/></dd></div>
        <div><dt>传输任务</dt><dd className="obsSerif"><SlotNumber value={transfers}/></dd></div>
        <div><dt>分享链接</dt><dd className="obsSerif"><SlotNumber value={shares}/></dd></div>
      </dl>
    </div>
    <nav className="obsStations" aria-label="模块入口">
      {tabs.filter(tab => station[tab.id]).map(tab => <button key={tab.id} type="button" className="obsStation obsLight" data-station={tab.id} data-fx-tilt onClick={() => onNavigate(tab.id)}>
        <span className="obsStationIcon" aria-hidden="true">{tab.icon}</span>
        <span className="obsStationText"><strong>{tab.label}</strong><span>{station[tab.id]}</span></span>
      </button>)}
    </nav>
    <div className="obsHomeGrid">
      <MusicCommandBoard />
      <section className="obsNodes" aria-label="存储节点">
        <header><h2>存储节点</h2><span>{onlineCount}/{clients.length} 在线</span></header>
        {clients.length ? <ul>{clients.slice(0, 6).map(client => <li key={client.id}><button type="button" onClick={() => onNavigate("terminals")}>
          <i className={`obsDot ${client.status === "online" ? "online" : client.status}`} aria-hidden="true"/>
          <strong>{client.name || client.id}</strong>
          <span>{NODE_STATE[client.status] || "离线"}</span>
          <time>{client.lastHeartbeatAt ? new Date(client.lastHeartbeatAt).toLocaleTimeString("zh-CN", { hour12: false }) : "--:--:--"}</time>
        </button></li>)}</ul> : <p className="obsEmptyLine">等待首个存储节点接入</p>}
      </section>
    </div>
    <Suspense fallback={<div className="tacFunBoard"><p className="tacEmptyLine">正在接入乐子信息流…</p></div>}>
      <FunFeedBoard />
    </Suspense>
    <LegalLine className="obsHomeLegal"/>
  </section>;
}

// Terminals page: nodes as instrument channels under the glass relay core.
export function NodeTopology({ clients, diagnostics = {} }) {
  return <NodeInstruments clients={clients} diagnostics={diagnostics} />;
}

// Transfer queue header: what is moving, with light running along the lanes while it does.
export function TransferDisplay({ uploads, downloads }) {
  const active = uploads + downloads;
  return <div className={`obsTransferHero${active ? " running" : ""}`}>
    <span className="obsTransferLanes" aria-hidden="true"><i/><i/><i/><i/><i/></span>
    <div className="obsTransferCopy">
      <h3>{active ? "正在传输" : "队列空闲"}</h3>
      <p>{active ? `${active} 个任务进行中，进度见下方。` : "上传或下载文件时，进度会出现在这里。"}</p>
    </div>
    <dl className="obsTransferStats">
      <div><dt>上传</dt><dd className="obsSerif">{uploads}</dd></div>
      <div><dt>下载</dt><dd className="obsSerif">{downloads}</dd></div>
    </dl>
  </div>;
}

const FILE_ICON = { video: VideoClipRegular, image: ImageRegular, audio: MusicNote2Regular, document: DocumentRegular };
export function FileTypeVisual({ mime = "", label = "" }) {
  const kind = mime.startsWith("video") ? "video" : mime.startsWith("image") ? "image" : mime.startsWith("audio") ? "audio" : "document";
  const Icon = FILE_ICON[kind];
  return <div className={`fileTypeVisual ${kind}`}>
    <span className={`obsOrb ${kind}`} aria-hidden="true"><Icon /></span>
    <span className="fileVisualLabel">{kind === "audio" ? "音频" : label}</span>
  </div>;
}
