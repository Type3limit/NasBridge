import { createAnswerCard } from "../plugins/ai-chat/formatters/cards.js";
import { encodeModelRef } from "../tools/llmClient.js";

const DEFAULT_MIN_PUBLISH_INTERVAL_MS = 120;
const MAX_OUTPUT_PREVIEW_CHARS = 400;

function compactText(value = "", limit = 160) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) {
    return "";
  }
  return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text;
}

function buildRunningCard({ mode = "text", subtitle = "流式生成中" } = {}) {
  return {
    type: mode === "multimodal" ? "image-analysis" : "ai-answer",
    status: "running",
    title: mode === "multimodal" ? "AI 看图中" : "AI 正在回复",
    subtitle,
    actions: [{ type: "cancel-bot-job", label: "停止生成" }]
  };
}

function summarizeArgsForAudit(toolName = "", args = {}) {
  if (!args || typeof args !== "object") {
    return { tool: toolName };
  }
  const keys = Object.keys(args).slice(0, 12);
  const filters = {};
  for (const key of ["query", "keyword", "path", "fileId", "command", "pattern", "action", "jobId"]) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== "") {
      filters[key] = compactText(String(args[key]), 120);
    }
  }
  return {
    tool: toolName,
    keys,
    ...(Object.keys(filters).length ? { filters } : {})
  };
}

function extractResultText(result) {
  if (!result) {
    return "";
  }
  if (typeof result === "string") {
    return result;
  }
  if (Array.isArray(result.content)) {
    return result.content
      .map((part) => (part?.type === "text" ? String(part.text || "") : ""))
      .filter(Boolean)
      .join("\n");
  }
  return JSON.stringify(result);
}

/**
 * Translates Pi AgentSession events into NasBridge ChatRoom streaming cards, star-map progress, and tool audits.
 */
export function createPiUiBridge({
  api,
  replyMessageId,
  mode = "text",
  provider = "openai",
  modelId = "",
  modelRef = "",
  contextLimit = null,
  intentText = "",
  suppressStatusProgress = false,
  minPublishIntervalMs = DEFAULT_MIN_PUBLISH_INTERVAL_MS
} = {}) {
  const jobId = String(api?.jobId || "").trim();
  const baseRoute = mode === "multimodal" ? "vision" : "text";
  const nodeHistory = [
    { jobId, route: baseRoute, node: "prepareInput", agentPhase: "PrepareInput", status: "completed", at: new Date().toISOString() },
    { jobId, route: baseRoute, node: "prepareContext", agentPhase: "PrepareContext", status: "completed", at: new Date().toISOString() }
  ];

  const activeTools = new Map();
  let latestText = "";
  let latestPublishedAt = 0;
  let firstChunkAt = 0;
  let hasStreamedTransientReply = false;
  let turnRound = 0;
  let totalToolCalls = 0;
  let lastAssistantMessage = null;
  let currentRoute = baseRoute;
  let publishQueue = Promise.resolve();
  const pendingAuditPromises = [];

  function queueTransientPublish(text, subtitle = "流式生成中") {
    const cleanText = String(text || "");
    if (!cleanText.trim() || typeof api?.publishTransientChatReply !== "function") {
      return;
    }
    hasStreamedTransientReply = true;
    latestPublishedAt = Date.now();
    const card = buildRunningCard({ mode, subtitle });
    publishQueue = publishQueue
      .then(() => api.publishTransientChatReply({
        id: replyMessageId,
        text: cleanText,
        card
      }))
      .catch(() => {});
  }

  function emitStarMapProgress({ nodeId, agentPhase, label, percent, details = {} }) {
    // Once streaming answer deltas take over replyMessageId, do not emit bot-status on the same messageId
    // because index.js maps job progress back onto bot-status:<jobId>.
    if (suppressStatusProgress || hasStreamedTransientReply || typeof api?.emitProgress !== "function") {
      return;
    }
    publishQueue = publishQueue
      .then(() => api.emitProgress({
        phase: nodeId,
        label,
        percent,
        graphState: {
          activeNode: nodeId,
          agentPhase,
          route: currentRoute,
          nodeHistory: [...nodeHistory],
          toolRound: turnRound,
          details: {
            type: "pi-harness",
            model: modelRef || modelId,
            intent: compactText(intentText, 80),
            ...details
          }
        },
        details
      }))
      .catch(() => {});
  }

  function pushCompletedNode(nodeId, agentPhase) {
    if (!nodeHistory.some((item) => item.node === nodeId)) {
      nodeHistory.push({
        jobId,
        route: currentRoute,
        node: nodeId,
        agentPhase,
        status: "completed",
        at: new Date().toISOString()
      });
    }
  }

  function onEvent(event = {}) {
    if (!event || typeof event !== "object") {
      return;
    }

    if (event.type === "agent_start") {
      emitStarMapProgress({
        nodeId: mode === "multimodal" ? "visionAnswer" : "textPlan",
        agentPhase: mode === "multimodal" ? "VisionAnswer" : "Plan",
        label: mode === "multimodal" ? "正在分析图片并生成回复" : "AI 正在分析问题",
        percent: 38
      });
      return;
    }

    if (event.type === "turn_start") {
      turnRound += 1;
      if (turnRound > 1) {
        emitStarMapProgress({
          nodeId: "textPlan",
          agentPhase: "Plan",
          label: `整理工具结果并继续推理（第 ${turnRound} 轮）`,
          percent: Math.min(82, 42 + turnRound * 8),
          details: { toolRound: turnRound }
        });
      }
      return;
    }

    if (event.type === "message_start" && event.message?.role === "assistant") {
      latestText = "";
      return;
    }

    if (event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta") {
      const delta = String(event.assistantMessageEvent.delta || "");
      if (!delta) {
        return;
      }
      if (!firstChunkAt) {
        firstChunkAt = Date.now();
        pushCompletedNode("textPlan", "Plan");
      }
      latestText += delta;
      if (Date.now() - latestPublishedAt >= minPublishIntervalMs) {
        queueTransientPublish(latestText);
      }
      return;
    }

    if (event.type === "message_end" && event.message?.role === "assistant") {
      lastAssistantMessage = event.message;
      const textParts = Array.isArray(event.message.content)
        ? event.message.content.filter((c) => c?.type === "text").map((c) => String(c.text || ""))
        : [];
      const fullText = textParts.join("").trim();
      if (fullText) {
        latestText = fullText;
      }
      return;
    }

    if (event.type === "tool_execution_start") {
      currentRoute = "textTools";
      pushCompletedNode("textPlan", "Plan");
      totalToolCalls += 1;
      const toolCallId = String(event.toolCallId || `tool_${totalToolCalls}`);
      const toolName = String(event.toolName || "tool").trim();
      const inputSummary = summarizeArgsForAudit(toolName, event.args);
      activeTools.set(toolCallId, {
        name: toolName,
        round: Math.max(0, turnRound - 1),
        startedAt: new Date().toISOString(),
        startedMs: Date.now(),
        inputSummary
      });
      Promise.resolve(api?.appendLog?.(`pi tool-call ${toolName}: ${JSON.stringify(inputSummary)}`)).catch(() => {});
      emitStarMapProgress({
        nodeId: "textTools",
        agentPhase: "ToolExecute/Observe",
        label: `正在执行工具: ${toolName}`,
        percent: Math.min(78, 46 + totalToolCalls * 5),
        details: {
          tools: [toolName],
          plannedToolCount: activeTools.size,
          toolRound: turnRound
        }
      });
      return;
    }

    if (event.type === "tool_execution_end") {
      const toolCallId = String(event.toolCallId || "");
      const meta = activeTools.get(toolCallId) || {
        name: String(event.toolName || "tool").trim(),
        round: Math.max(0, turnRound - 1),
        startedAt: new Date().toISOString(),
        startedMs: Date.now(),
        inputSummary: { tool: String(event.toolName || "tool").trim() }
      };
      activeTools.delete(toolCallId);
      const finishedAt = new Date().toISOString();
      const durationMs = Math.max(0, Date.now() - meta.startedMs);
      const outputText = extractResultText(event.result);
      const status = event.isError ? "failed" : "completed";
      if (typeof api?.recordAuditEvent === "function") {
        pendingAuditPromises.push(
          Promise.resolve(api.recordAuditEvent({
            name: meta.name,
            status,
            round: meta.round,
            startedAt: meta.startedAt,
            finishedAt,
            durationMs,
            inputSummary: meta.inputSummary,
            ...(event.isError
              ? { errorSummary: { message: compactText(outputText, MAX_OUTPUT_PREVIEW_CHARS) } }
              : { resultSummary: { preview: compactText(outputText, MAX_OUTPUT_PREVIEW_CHARS) } })
          })).catch(() => {})
        );
      }
      Promise.resolve(api?.appendLog?.(`pi tool-result ${meta.name} (${status}, ${durationMs}ms)`)).catch(() => {});
      return;
    }

    if (event.type === "compaction_start") {
      Promise.resolve(api?.appendLog?.(`pi compaction started: reason=${event.reason || "threshold"}`)).catch(() => {});
      return;
    }

    if (event.type === "compaction_end") {
      Promise.resolve(api?.appendLog?.(`pi compaction ended: aborted=${Boolean(event.aborted)} error=${event.errorMessage || ""}`)).catch(() => {});
    }
  }

  async function flush() {
    if (latestText.trim() && !hasStreamedTransientReply) {
      queueTransientPublish(latestText);
    } else if (latestText.trim()) {
      queueTransientPublish(latestText);
    }
    await publishQueue;
    await Promise.allSettled(pendingAuditPromises);
  }

  function buildFinalStats(finalAnswerText = "") {
    const usage = lastAssistantMessage?.usage || null;
    const responseModel = String(lastAssistantMessage?.responseModel || lastAssistantMessage?.model || modelId || "").trim();
    const resolvedModelRef = responseModel ? encodeModelRef(provider, responseModel) : (modelRef || modelId);
    const promptTokens = usage
      ? (Number(usage.input || 0) + Number(usage.cacheRead || 0) + Number(usage.cacheWrite || 0)) || null
      : null;
    const outputTokens = usage?.output != null ? Number(usage.output) : null;
    const elapsedSec = firstChunkAt > 0 ? (Date.now() - firstChunkAt) / 1000 : 0;
    const estimatedOutput = outputTokens ?? Math.max(1, Math.ceil(String(finalAnswerText || "").length / 2));
    const tokensPerSecond = elapsedSec > 0.5 && estimatedOutput > 0
      ? Math.round(estimatedOutput / elapsedSec)
      : null;

    return {
      resolvedModelRef,
      stats: {
        promptTokens,
        promptTokensEstimated: promptTokens == null,
        contextLimit,
        tokensPerSecond,
        tokensPerSecondEstimated: tokensPerSecond != null && outputTokens == null
      }
    };
  }

  function buildAnswerCardPayload(answer, activeSession = null) {
    const { resolvedModelRef, stats } = buildFinalStats(answer);
    return {
      resolvedModelRef,
      stats,
      card: createAnswerCard(answer, resolvedModelRef, mode, activeSession, stats)
    };
  }

  return {
    onEvent,
    flush,
    getLastText: () => String(latestText || "").trim(),
    getToolCallsCount: () => totalToolCalls,
    buildAnswerCardPayload
  };
}
