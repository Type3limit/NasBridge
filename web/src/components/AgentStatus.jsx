import React, { useMemo } from "react";

/*
 * The AI job's progress while it runs, after "kept" and the Agent Status
 * component on recent.design: one ring per stage of the route, innermost
 * first. Finished stages are lit, the running one assembles segment by
 * segment, the rest are outlines. Beside it: the running stage, what it is
 * doing, and the time so far; under it, the stages by name.
 * SVG and CSS only; it replaced the three.js star map.
 */

const STAGE_LABELS = {
  prepareInput: "解析输入",
  prepareContext: "准备上下文",
  command: "指令处理",
  recovery: "会话恢复",
  delegateResolve: "委托解析",
  delegateExecute: "委托执行",
  visionCollect: "图片采集",
  visionBuild: "多模态构建",
  visionAnswer: "视觉回答",
  textPlan: "规划策略",
  textTools: "工具调用",
  textAnswer: "生成回复"
};

const ROUTE_ORDER = {
  text: ["prepareInput", "prepareContext", "textPlan", "textTools", "textAnswer"],
  textTools: ["prepareInput", "prepareContext", "textPlan", "textTools", "textAnswer"],
  vision: ["prepareInput", "prepareContext", "visionCollect", "visionBuild", "visionAnswer"],
  command: ["prepareInput", "command"],
  recovery: ["prepareInput", "recovery"],
  delegate: ["prepareInput", "delegateResolve", "delegateExecute"]
};

function compactText(value, maxLength = 120) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > maxLength ? `${text.slice(0, Math.max(0, maxLength - 1))}…` : text;
}

function compactList(value, maxItems = 3) {
  const items = (Array.isArray(value) ? value : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  if (!items.length) return "";
  const visible = items.slice(0, maxItems).join("，");
  return items.length > maxItems ? `${visible} 等 ${items.length} 项` : visible;
}

// What the running stage is doing, from the graph's own details.
function detailFromGraph(gs) {
  const details = gs?.details && typeof gs.details === "object" ? gs.details : null;
  if (!details) return "";
  const planned = compactList(details.tools);
  if (planned) return compactText(`准备调用：${planned}`);
  const executed = compactList(details.executedTools);
  if (executed) return compactText(`已执行：${executed}`);
  if (details.delegated) return compactText(`委派给：${details.delegated}`);
  if (details.intent) return compactText(`意图：${details.intent}`);
  if (details.route) return compactText(`路由：${details.route}`);
  if (details.model) return compactText(`模型：${details.model}`);
  if (typeof details.historyCount === "number") return `上下文：${details.historyCount} 条历史消息`;
  return "";
}

// Failing that, from the status text the job wrote into the card.
function detailFromBody(body) {
  if (!body || typeof body !== "string") return "";
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return "";
  const toolIntent = lines.find((line) => /^Intent[：:].*(工具调用|已执行)/i.test(line));
  if (toolIntent) return compactText(toolIntent.replace(/^Intent[：:]\s*/i, ""));
  const stageLine = lines.find((line) => /^当前阶段[：:]/.test(line));
  const routeLine = lines.find((line) => /^路由决策[：:]/.test(line));
  if (stageLine && routeLine) {
    return compactText(`${stageLine.replace(/^当前阶段[：:]\s*/, "")}，${routeLine.replace(/^路由决策[：:]\s*/, "")}`);
  }
  if (stageLine) return compactText(stageLine);
  const modelLine = lines.find((line) => /^模型[：:]/.test(line));
  if (modelLine) return compactText(modelLine);
  const intentLine = lines.find((line) => /^Intent[：:]/.test(line));
  if (intentLine) return compactText(intentLine);
  for (const [pattern, prefix] of [[/search\s*terms/i, "检索词"], [/已执行检索/, "已检索"]]) {
    const start = lines.findIndex((line) => pattern.test(line));
    if (start < 0) continue;
    const terms = [];
    for (let i = start + 1; i < lines.length && lines[i].startsWith("- "); i += 1) terms.push(lines[i].slice(2).trim());
    if (terms.length) return compactText(`${prefix}：${terms.join("，")}`);
  }
  return compactText(lines[1] || lines[0] || "");
}

function stageState(node, gs) {
  if (gs.activeNode === node) return "active";
  const history = Array.isArray(gs.nodeHistory) ? gs.nodeHistory : [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.node !== node) continue;
    if (history[i].status === "completed") return "done";
    if (history[i].status === "failed" || history[i].status === "cancelled") return "failed";
    break;
  }
  return "pending";
}

// Ring geometry in a 64 × 64 box: radii step out from the centre, each ring
// cut into a fixed, uneven run of segments so the rings read as a dial.
const C = 32;
const OUTER = 29;
function point(r, deg) {
  const a = (deg * Math.PI) / 180;
  return `${(C + r * Math.sin(a)).toFixed(2)} ${(C - r * Math.cos(a)).toFixed(2)}`;
}
function ringPaths(index, radius) {
  const count = 3 + index + (index % 2);
  const weights = Array.from({ length: count }, (_, j) => 1 + ((index * 7 + j * 5) % 4) * 0.4);
  const total = weights.reduce((sum, w) => sum + w, 0);
  const gap = (3.4 / radius) * (180 / Math.PI);
  let at = index * 41;
  return weights.map((w) => {
    const sweep = (w / total) * 360;
    const from = at + gap / 2;
    const to = at + sweep - gap / 2;
    at += sweep;
    return `M${point(radius, from)}A${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${point(radius, to)}`;
  });
}

export function AgentStatus({ graphState, status = "running", elapsedText = "", detailBody = "" }) {
  const gs = graphState && typeof graphState === "object" ? graphState : {};
  const order = ROUTE_ORDER[gs.route] || ROUTE_ORDER.text;
  const queued = status === "queued";

  const stages = useMemo(() => {
    const states = order.map((node) => (queued ? "pending" : stageState(node, gs)));
    // A stage the route went past without running it (a direct reply skips the tools).
    const lastReached = states.reduce((last, state, i) => (state === "pending" ? last : i), -1);
    return order.map((node, i) => ({
      node,
      label: STAGE_LABELS[node] || node,
      state: states[i] === "pending" && i < lastReached ? "skipped" : states[i]
    }));
  }, [order, gs, queued]);

  const rings = useMemo(() => {
    const step = order.length > 1 ? Math.min(6.5, 20 / (order.length - 1)) : 0;
    const width = Math.max(2.2, Math.min(3.2, step * 0.5 || 3.2));
    return order.map((node, i) => ({ node, width, paths: ringPaths(i, OUTER - (order.length - 1 - i) * step) }));
  }, [order]);

  const active = stages.find((stage) => stage.state === "active");
  const round = Number(gs.toolRound) > 0 ? Number(gs.toolRound) : 0;
  const detail = queued ? "已收到请求，正在排队。" : (detailFromGraph(gs) || detailFromBody(detailBody));

  return (
    <div className={`agentStatus${queued ? " queued" : ""}`}>
      <div className="agentStatusGlyph" aria-hidden="true">
        <svg viewBox="0 0 64 64">
          {rings.map((ring, i) => (
            <g key={ring.node} className={`agentRing is-${stages[i].state}`} style={{ "--sw": ring.width }}>
              {ring.paths.map((d, j) => <path key={j} d={d} style={{ "--i": j }} />)}
            </g>
          ))}
          <circle className="agentCore" cx={C} cy={C} r="3" />
        </svg>
      </div>
      <div className="agentStatusHead">
        <span className="agentStatusStage">{queued ? "排队中" : active?.label || "处理中"}</span>
        {round ? <span className="agentStatusRound">第 {round} 轮</span> : null}
        {elapsedText ? <span className="agentStatusClock">{elapsedText}</span> : null}
      </div>
      {detail ? <div className="agentStatusDetail">{detail}</div> : null}
      <ol className="agentStatusStages" aria-label="处理阶段">
        {stages.map((stage) => (
          <li key={stage.node} className={`agentStage is-${stage.state}`} aria-current={stage.state === "active" ? "step" : undefined}>
            {stage.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
