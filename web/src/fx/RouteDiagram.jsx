/*
 * Link route schematic (recent.design x2hewj5, Node Connection Interaction).
 * Browser and storage node with the three ways between them: the signalling
 * server (always needed to set up), a direct P2P line and a TURN relay. The
 * route in use is drawn solid with traffic pulses; the others stay dotted.
 */
const PATHS = {
  direct: "M132 75 H428",
  relay: "M70 56 V20 H218 M342 20 H490 V56",
  signal: "M70 94 V130 H218 M342 130 H490 V94"
};

function pickPeer(diag = {}) {
  const peers = Object.values(diag.peers || {});
  return peers.find(peer => (peer.connectionState || peer.iceState) === "connected") || peers[0] || {};
}

export function describeRoute(diag = {}) {
  const peer = pickPeer(diag);
  const connected = (peer.connectionState || peer.iceState) === "connected";
  const relayed = diag.route === "relay" || peer.localCandidateType === "relay" || peer.remoteCandidateType === "relay";
  const route = connected || diag.route === "direct" || diag.route === "relay" ? (relayed ? "relay" : "direct") : "idle";
  const candidates = peer.localCandidateType || peer.remoteCandidateType ? `${peer.localCandidateType || "?"} → ${peer.remoteCandidateType || "?"}` : "";
  return { route, candidates };
}

function Box({ x, y, w, h, title, sub, active }) {
  return (
    <g className={`fxRouteBox${active ? " active" : ""}`}>
      <rect x={x} y={y} width={w} height={h} rx={h / 2} />
      <text x={x + w / 2} y={y + (sub ? 16 : h / 2 + 4)} textAnchor="middle">{title}</text>
      {sub ? <text className="sub" x={x + w / 2} y={y + 30} textAnchor="middle">{sub}</text> : null}
    </g>
  );
}

export default function RouteDiagram({ diag, wsState, nodeName = "存储节点" }) {
  const { route, candidates } = describeRoute(diag);
  const signal = wsState === "open";
  const summary = route === "direct"
    ? `正在走 P2P 直连${candidates ? `（${candidates}）` : ""}，数据不经过服务器。`
    : route === "relay"
      ? `正在经 TURN 中继转发${candidates ? `（${candidates}）` : ""}，速度受中继带宽限制。`
      : signal
        ? "信令已连上，还没有建立数据通道；打开文件或预览时会自动连接。"
        : "信令未连接，先点上方的“拉起全部 WS”。";
  return (
    <figure className={`fxRoute route-${route}`}>
      <svg viewBox="0 0 560 150" role="img" aria-label={summary}>
        {["signal", "relay", "direct"].map(kind => {
          const live = kind === "signal" ? signal : route === kind;
          return (
            <g key={kind} className={`fxRouteLink ${kind}${live ? " live" : ""}`}>
              <path className="wire" d={PATHS[kind]} />
              {live ? <path className="pulse" d={PATHS[kind]} pathLength="100" /> : null}
            </g>
          );
        })}
        <Box x={10} y={56} w={122} h={38} title="本机浏览器" active />
        <Box x={428} y={56} w={122} h={38} title={nodeName.length > 9 ? `${nodeName.slice(0, 8)}…` : nodeName} active={route !== "idle"} />
        <Box x={218} y={4} w={124} h={32} title="TURN 中继" active={route === "relay"} />
        <Box x={218} y={114} w={124} h={32} title="信令服务器" active={signal} />
        <text className="fxRouteTag" x={280} y={68} textAnchor="middle">{route === "direct" ? "P2P 直连" : "直连通道"}</text>
      </svg>
      <figcaption>{summary}</figcaption>
    </figure>
  );
}
