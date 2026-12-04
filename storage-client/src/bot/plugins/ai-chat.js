import { runAiChatGraph } from "../langgraph/aiChatGraph.js";
import { createAiChatGraphExecution } from "../langgraph/nodes/aiChatNodes.js";
import { runPiAiChat } from "../pi/runPiAiChat.js";
import { createBotPlugin } from "./base.js";

export function resolveAiHarnessMode() {
  const mode = String(process.env.AI_HARNESS || "pi").trim().toLowerCase();
  return mode === "legacy" ? "legacy" : "pi";
}

export function createAiChatPlugin() {
  return createBotPlugin({
    botId: "ai.chat",
    displayName: "AI Chat",
    aliases: ["ai", "assistant"],
    description: "Read compact room context, answer questions, summarize chat, analyze images, inspect NasBridge code, and delegate to other bots.",
    capabilities: ["reply.chat", "llm.text", "llm.multimodal", "tool-call", "delegate.bot"],
    permissions: {
      readChatHistory: true,
      readChatAttachments: true,
      readLibrary: true,
      llm: true,
      multimodal: true,
      replyChat: true,
      publishJobEvents: true
    },
    limits: {
      maxConcurrentJobs: 1,
      timeoutMs: 15 * 60 * 1000
    },
    async execute(context, api) {
      if (resolveAiHarnessMode() === "legacy") {
        return runAiChatGraph(createAiChatGraphExecution({ context, api }));
      }
      return runPiAiChat(context, api);
    }
  });
}