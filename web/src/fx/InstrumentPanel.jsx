import { useEffect, useState } from "react";
import RelayCore, { useGlassCore } from "./RelayCore";
import SlotNumber from "./SlotNumber";
import { clamp } from "./env";

/*
 * Storage nodes as instrument channels (recent.design ycdnfr7, Pressure
 * Monitor Interface). Each node gets two dials (link quality, load), plain
 * readouts and a trend line of its P2P throughput. Samples are
 * taken when the diagnostics change, never on a timer, so a quiet network
 * draws a flat line and nothing moves. The glass relay core heads the page.
 */

const ROLES = ["download", "upload", "preview", "control"];
const HISTORY = 48;
const history = new Map();

function summarize(diag = {}) {
  let rx = 0;
  let tx = 0;
  let connected = 0;
  let relay = false;
  for (const role of ROLES) {
    const peer = diag.peers?.[role];
    if (!peer) continue;
    rx += peer.currentRecvBps || 0;
    tx += peer.currentSendBps || 0;
    if ((peer.connectionState || peer.iceState) === "connected") connected += 1;
    if (peer.localCandidateType === "relay" || peer.remoteCandidateType === "relay") relay = true;
  }
  const route = diag.route && diag.route !== "unknown" ? diag.route : connected ? (relay ? "relay" : "direct") : "idle";
  return { rx, tx, route, retries: diag.retries || 0, routeLabel: diag.routeLabel || "" };
}

const ROUTE_TEXT = { direct: "直连", relay: "中继", idle: "空闲" };
const ROUTE_QUALITY = { direct: 0.92, relay: 0.56, idle: 0.12 };

function formatAgo(seconds) {
  if (seconds < 5) return "刚刚";
  if (seconds < 60) return `${Math.round(seconds)} 秒前`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} 小时前`;
  return `${Math.round(seconds / 86400)} 天前`;
}

function formatRate(bytes) {
  if (!bytes) return "0 B/s";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  const power = Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3));
  return `${(bytes / 1000 ** power).toFixed(power ? 1 : 0)} ${units[power]}`;
}

function polar(radius, degrees) {
  const rad = (degrees * Math.PI) / 180;
  return [radius * Math.sin(rad), -radius * Math.cos(rad)];
}

function Knob({ value, label, reading }) {
  const angle = -135 + 270 * clamp(value, 0, 1);
  const ticks = Array.from({ length: 19 }, (_, i) => -135 + i * 15);
  return (
    <figure className="fxKnob" data-tip={`${label} ${reading}`} data-tip-gauge={clamp(value, 0, 1).toFixed(2)}>
      <svg viewBox="-34 -34 68 68" aria-hidden="true">
        {ticks.map(tick => {
          const [x1, y1] = polar(26, tick);
          const [x2, y2] = polar(tick % 45 === 0 ? 32 : 30, tick);
          return <line key={tick} className={tick <= angle + 0.5 ? "lit" : ""} x1={x1} y1={y1} x2={x2} y2={y2} />;
        })}
        <circle className="fxKnobBody" r="20" />
        <circle className="fxKnobCap" r="3" />
        <line className="fxKnobPointer" x1="0" y1="0" x2={polar(15, angle)[0]} y2={polar(15, angle)[1]} />
      </svg>
      <figcaption><span>{label}</span><b>{reading}</b></figcaption>
    </figure>
  );
}

function Trend({ samples }) {
  const values = samples.length > 1 ? samples : [samples[0] || 0, samples[0] || 0];
  const peak = Math.max(1000, ...values);
  const points = values.map((value, index) => `${((index / (values.length - 1)) * 100).toFixed(2)},${(30 - (value / peak) * 26).toFixed(2)}`);
  return (
    <svg className="fxTrend" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      <path className="fxTrendArea" d={`M0,32 L${points.join(" L")} L100,32 Z`} />
      <polyline className="fxTrendLine" points={points.join(" ")} />
    </svg>
  );
}

function Channel({ client, diag }) {
  const { rx, tx, route, retries, routeLabel } = summarize(diag);
  const online = client.status === "online";
  const state = online ? "online" : client.status === "disabled" ? "disabled" : "offline";
  const [samples, setSamples] = useState(() => history.get(client.id) || []);
  useEffect(() => {
    const next = [...(history.get(client.id) || []), rx + tx].slice(-HISTORY);
    history.set(client.id, next);
    setSamples(next);
  }, [client.id, rx, tx]);
  const heartbeat = client.lastHeartbeatAt ? Math.max(0, (Date.now() - new Date(client.lastHeartbeatAt).getTime()) / 1000) : 0;
  const quality = online ? ROUTE_QUALITY[route] ?? 0.12 : 0;
  const load = clamp(Math.log10(1 + rx + tx) / 8, 0, 1);
  return (
    <article className={`fxChannel ${state}`}>
      <header>
        <h3 title={client.name || client.id}>{client.name || client.id}</h3>
        <span className="fxLamp"><i />{online ? "在线" : state === "disabled" ? "已停用" : "离线"}</span>
      </header>
      <div className="fxChannelBody">
        <Knob value={quality} label="链路" reading={online ? routeLabel || ROUTE_TEXT[route] || route : "断开"} />
        <Knob value={load} label="负载" reading={formatRate(rx + tx)} />
        <dl className="fxReadouts">
          <div><dt>下行</dt><dd>{formatRate(rx)}</dd></div>
          <div><dt>上行</dt><dd>{formatRate(tx)}</dd></div>
          <div><dt>心跳</dt><dd>{client.lastHeartbeatAt ? formatAgo(heartbeat) : "—"}</dd></div>
          <div><dt>重试</dt><dd>{retries} 次</dd></div>
        </dl>
      </div>
      <Trend samples={samples} />
      <footer><span>{client.id}</span><span>近 {samples.length} 次采样的吞吐</span></footer>
    </article>
  );
}

export default function NodeInstruments({ clients = [], diagnostics = {} }) {
  const glass = useGlassCore();
  const online = clients.filter(client => client.status === "online").length;
  const mix = { direct: 0, relay: 0, idle: 0 };
  let total = 0;
  for (const client of clients) {
    const { route, rx, tx } = summarize(diagnostics[client.id]);
    if (client.status === "online") mix[route in mix ? route : "idle"] += 1;
    total += rx + tx;
  }
  return (
    <div className="fxInstruments">
      <section className="fxCoreDeck">
        <RelayCore value={online} label={`在线节点 ${online} / ${clients.length}`} />
        <div className="fxCoreReadout">
          <span className="fxCoreKicker">在线节点</span>
          <strong><SlotNumber value={online} /><small>/ {clients.length}</small></strong>
          <dl>
            <div><dt>直连</dt><dd><SlotNumber value={mix.direct} /></dd></div>
            <div><dt>中继</dt><dd><SlotNumber value={mix.relay} /></dd></div>
            <div><dt>空闲</dt><dd><SlotNumber value={mix.idle} /></dd></div>
            <div><dt>合计吞吐</dt><dd>{formatRate(total)}</dd></div>
          </dl>
          {/* Only the WebGL core turns; the CSS cube that stands in for it does not. */}
          <p>{glass ? "拖动玻璃核心可以转动它；" : ""}节点上线或下线时，读数会随之翻转。</p>
        </div>
      </section>
      {clients.length
        ? <div className="fxChannels">{clients.map(client => <Channel key={client.id} client={client} diag={diagnostics[client.id]} />)}</div>
        : <p className="fxInstrumentsEmpty">还没有存储节点接入。在存储设备上启动客户端后，它会出现在这里。</p>}
    </div>
  );
}
