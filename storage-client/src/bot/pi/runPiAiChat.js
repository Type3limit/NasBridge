import os from "node:os";
import path from "node:path";
import {
  DefaultResourceLoader,
  SettingsManager,
  createAgentSession
} from "@mariozechner/pi-coding-agent";
import { createBotJobMessageId } from "../context.js";
import { handleAiChatCommandRoute } from "../langgraph/nodes/commandNodes.js";
import { handleAiChatPrepareContextRoute } from "../langgraph/nodes/prepareContextNodes.js";
import { prepareAiChatGraphState } from "../langgraph/nodes/prepareInputNodes.js";
import { MAX_VISION_IMAGES } from "../plugins/ai-chat/constants.js";
import { delegateBotInvocation } from "../plugins/ai-chat/delegation.js";
import { findBotInvocationInAnswer } from "../plugins/ai-chat/selectors/botInvocations.js";
import { isImageAttachment } from "../plugins/ai-chat/selectors/intents.js";
import { appendAiSessionTurn } from "../plugins/ai-chat/services/aiSessions.js";
import { attachmentToDataUrl } from "../plugins/ai-chat/utils/imageData.js";
import { listReferencedChatAttachments } from "../tools/chatAssets.js";
import { resolvePiModelConfig } from "./piModelAdapter.js";
import { openPiSessionManager } from "./piSessionStore.js";
import { buildPiSessionToolConfig, resolvePiWorkspaceRoot } from "./piToolBridge.js";
import { createPiUiBridge } from "./piUiBridge.js";

function parseDataUrlToImageContent(dataUrl = "", fallbackMime = "image/jpeg") {
  const match = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/i);
  if (!match) {
    return null;
  }
  return {
    type: "image",
    mimeType: String(match[1] || fallbackMime).trim() || fallbackMime,
    data: match[2]
  };
}

function buildPiSystemPrompt({ baseSystemPrompt = "", codingEnabled = false, workspaceRoot = "", storageRoot = "" } = {}) {
  if (!codingEnabled) {
    return baseSystemPrompt;
  }
  const normalizedWorkspace = String(workspaceRoot || "").replace(/\\/g, "/");
  const normalizedStorage = String(storageRoot || "").replace(/\\/g, "/");
  return [
    baseSystemPrompt,
    "",
    "## 代码诊断与自我修复权限（仅管理员）",
    `- NasBridge 项目源码根目录：\`${normalizedWorkspace}\`（你已启用 Pi 编码工具：read / ls / find / grep / edit / write / bash）。`,
    "- 当管理员让你排查或修复 NasBridge 自身问题（如 web / server / storage-client / music-lib-bridge 的 bug）时，可以直接用 grep/read 查源码，用 edit/write 改代码，并用 bash 跑相关单测验证。",
    `- 安全与保密边界：用户网盘媒体文件（\`${normalizedStorage || "E:/NAS_DATA"}\`）仍优先通过 NAS 文件库受控工具操作；严禁在回复中输出 .env 密钥、Cookie、Token 或私密凭据；不要擅自 kill 正在托管运行的 storage-client/music-lib-bridge 主进程。`
  ].filter(Boolean).join("\n");
}

function buildPiUserPrompt({
  context,
  prepared,
  legacySeedText = "",
  recentMessages = [],
  includeVisionPrompt = false
} = {}) {
  const requesterName = String(context?.requester?.displayName || "用户").trim();
  const requesterRole = String(context?.requester?.role || "user").trim();
  const recentRoomLines = Array.isArray(recentMessages) && recentMessages.length
    ? recentMessages.slice(-12).map((msg) => {
        const who = String(msg?.author?.displayName || "用户").trim();
        const body = String(msg?.text || msg?.card?.body || msg?.card?.title || "").trim().slice(0, 260);
        return body ? `- ${who}: ${body}` : "";
      }).filter(Boolean)
    : [];

  const sections = [];
  if (legacySeedText) {
    sections.push(legacySeedText);
  }
  if (recentRoomLines.length) {
    sections.push(`[最近聊天室参考消息]\n${recentRoomLines.join("\n")}`);
  }
  sections.push(`[当前请求 | 提问人: ${requesterName} (${requesterRole})]\n${String(prepared?.toolAwarePrompt || prepared?.effectivePrompt || "").trim()}`);
  if (includeVisionPrompt) {
    sections.push("请结合附带的图片进行回答，优先分析当前消息中的图片附件。");
  }
  return sections.join("\n\n");
}

async function collectPiImages({ prepared, api, context }) {
  const attachments = await listReferencedChatAttachments({
    storageRoot: api.storageRoot,
    hostClientId: context.chat.hostClientId,
    attachments: context.attachments,
    messages: prepared.recentMessages || [],
    limit: MAX_VISION_IMAGES,
    mimePrefix: "image/"
  });
  if (!attachments.length) {
    return [];
  }
  const images = [];
  for (const attachment of attachments) {
    if (!isImageAttachment(attachment) && !String(attachment?.mimeType || "").startsWith("image/")) {
      continue;
    }
    const encoded = await attachmentToDataUrl(attachment);
    const parsed = parseDataUrlToImageContent(encoded.dataUrl, attachment.mimeType);
    if (parsed) {
      images.push(parsed);
    }
  }
  return images;
}

/**
 * Executes an ai.chat plugin invocation using the Pi Coding Agent SDK while preserving NasBridge UI/audit contracts.
 */
export async function runPiAiChat(context, api) {
  api.throwIfCancelled?.();

  // 1. Reuse existing input parsing (session/model directives, recovery confirmation, nested @bot detection).
  const initial = await prepareAiChatGraphState({ context, api });
  const prepared = initial.prepared || {};

  // 2. Keep slash commands (/models, /new, /job, /trace, /health...) completely free of LLM cost.
  if (initial.route === "command") {
    const commandOut = await handleAiChatCommandRoute({ prepared });
    return commandOut.result;
  }

  // 3. Keep explicit nested @bot delegation direct.
  if (initial.route === "delegate" && prepared.delegatedInvocation?.invocation) {
    const delegated = await delegateBotInvocation(
      api,
      context,
      prepared.delegatedInvocation.invocation,
      prepared.activeSession || null,
      prepared.delegatedInvocation.options || {}
    );
    if (prepared.delegatedInvocation.kind === "natural-music" && prepared.activeSession) {
      await appendAiSessionTurn(api.appDataRoot, prepared.activeSession, prepared.effectivePrompt || "", delegated.reply);
    }
    return {
      chatReply: delegated.chatReply,
      importedFiles: [],
      artifacts: delegated.artifacts
    };
  }

  // 4. Load health snapshot, room history, and NAS system prompt.
  const contextOut = await handleAiChatPrepareContextRoute({ prepared });
  const enrichedPrepared = contextOut.prepared || prepared;
  const visionRequest = Boolean(enrichedPrepared.visionRequest || (context.attachments || []).some(isImageAttachment));
  const mode = visionRequest ? "multimodal" : "text";
  const activeSession = enrichedPrepared.activeSession || null;
  const workspaceRoot = resolvePiWorkspaceRoot();
  const replyMessageId = createBotJobMessageId(context.jobId);

  // 5. Collect image inputs when requested (or allow fallback when user asked about images without attachments).
  let images = [];
  if (visionRequest) {
    images = await collectPiImages({ prepared: enrichedPrepared, api, context });
    if (!images.length && !(context.attachments || []).length && /看图|识别图中|图片里|截图中/.test(enrichedPrepared.effectivePrompt || "")) {
      throw new Error("没有找到可供分析的聊天图片，请附带图片后再 @ai");
    }
  }

  // 6. Resolve provider/model and configure tools, session, system prompt, and UI bridge.
  const modelConfig = resolvePiModelConfig({
    modelOverride: enrichedPrepared.modelOverride || "",
    defaultTextModel: enrichedPrepared.defaultTextModel || "",
    defaultMultimodalModel: enrichedPrepared.defaultMultimodalModel || "",
    visionRequest: Boolean(visionRequest && images.length)
  });
  const toolConfig = buildPiSessionToolConfig({
    api,
    context,
    recentMessages: enrichedPrepared.recentMessages || [],
    recoveryGuidance: enrichedPrepared.recoveryGuidance || null
  });
  const systemPrompt = buildPiSystemPrompt({
    baseSystemPrompt: enrichedPrepared.systemPrompt || "",
    codingEnabled: toolConfig.codingEnabled,
    workspaceRoot,
    storageRoot: api.storageRoot
  });

  const agentDir = api.appDataRoot
    ? path.join(api.appDataRoot, "pi-agent")
    : path.join(os.tmpdir(), "nas-pi-agent");
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true },
    retry: { enabled: true, maxRetries: 2, baseDelayMs: 1000, maxDelayMs: 8000 }
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: workspaceRoot,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () => systemPrompt
  });
  await resourceLoader.reload();

  const { sessionManager, legacySeedText } = await openPiSessionManager({
    appDataRoot: api.appDataRoot,
    activeSession
  });

  const { session } = await createAgentSession({
    cwd: workspaceRoot,
    agentDir,
    authStorage: modelConfig.authStorage,
    modelRegistry: modelConfig.modelRegistry,
    model: modelConfig.model,
    thinkingLevel: "off",
    tools: toolConfig.tools,
    noTools: toolConfig.noTools,
    customTools: toolConfig.customTools,
    resourceLoader,
    sessionManager,
    settingsManager
  });

  const uiBridge = createPiUiBridge({
    api,
    replyMessageId,
    mode,
    provider: modelConfig.provider,
    modelId: modelConfig.modelId,
    modelRef: modelConfig.modelRef,
    contextLimit: modelConfig.contextLimit,
    intentText: enrichedPrepared.effectivePrompt || "",
    suppressStatusProgress: Boolean(visionRequest)
  });

  const unsubscribe = session.subscribe(uiBridge.onEvent);
  const onAbort = () => {
    session.abort().catch(() => {});
  };
  api.signal?.addEventListener("abort", onAbort, { once: true });

  await api.appendLog(
    `pi harness start: model=${modelConfig.modelRef} codingTools=${toolConfig.codingEnabled} customTools=${toolConfig.customTools.length} images=${images.length}`
  );

  try {
    const userPrompt = buildPiUserPrompt({
      context,
      prepared: enrichedPrepared,
      legacySeedText,
      recentMessages: enrichedPrepared.recentMessages || [],
      includeVisionPrompt: images.length > 0
    });

    await session.prompt(userPrompt, images.length ? { images } : undefined);
    await uiBridge.flush();
    api.throwIfCancelled?.();

    const answer = String(session.getLastAssistantText() || uiBridge.getLastText() || "").trim()
      || "模型没有返回可显示的内容。";

    // Preserve compatibility if the model replies with a first-line @bot command.
    const catalog = Array.isArray(enrichedPrepared.catalog) ? enrichedPrepared.catalog : api.listBots?.() || [];
    const delegatedFromAnswer = findBotInvocationInAnswer(answer, catalog);
    if (delegatedFromAnswer) {
      const delegated = await delegateBotInvocation(api, context, delegatedFromAnswer, activeSession, {
        replyMessageId,
        triggerType: "delegated-from-ai-answer",
        subtitle: `模型: ${modelConfig.modelRef} · 已委派给 ${delegatedFromAnswer.target.displayName}`
      });
      if (activeSession) {
        await appendAiSessionTurn(api.appDataRoot, activeSession, enrichedPrepared.toolAwarePrompt || "", delegated.reply);
      }
      return {
        chatReply: delegated.chatReply,
        importedFiles: [],
        artifacts: delegated.artifacts
      };
    }

    let nextSession = activeSession;
    if (nextSession) {
      nextSession = await appendAiSessionTurn(
        api.appDataRoot,
        nextSession,
        enrichedPrepared.toolAwarePrompt || enrichedPrepared.effectivePrompt || "",
        answer
      );
    }

    const { card, resolvedModelRef } = uiBridge.buildAnswerCardPayload(answer, nextSession);
    const chatReply = await api.publishChatReply({
      id: replyMessageId,
      text: answer,
      card
    });

    return {
      chatReply,
      importedFiles: [],
      artifacts: [{
        type: mode === "multimodal" ? "vision" : "answer",
        harness: "pi",
        model: resolvedModelRef,
        toolCalls: uiBridge.getToolCallsCount(),
        codingTools: toolConfig.codingEnabled,
        imageCount: images.length,
        streamed: true,
        sessionId: nextSession?.id || null
      }]
    };
  } finally {
    api.signal?.removeEventListener("abort", onAbort);
    unsubscribe();
    session.dispose();
  }
}
