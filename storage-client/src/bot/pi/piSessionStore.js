import fs from "node:fs";
import path from "node:path";
import { SessionManager } from "@mariozechner/pi-coding-agent";
import { AI_SESSION_DIR_NAME } from "../plugins/ai-chat/constants.js";
import { readAiSessionMessages } from "../plugins/ai-chat/services/aiSessions.js";

const PI_SESSION_SUBDIR = "pi";

/**
 * Computes the persistent Pi JSONL path bound to a NasBridge #sessionId.
 */
export function getPiSessionFilePath(appDataRoot = "", sessionId = 0) {
  return path.join(String(appDataRoot || ""), AI_SESSION_DIR_NAME, PI_SESSION_SUBDIR, `${Number(sessionId) || 0}.jsonl`);
}

/**
 * Formats legacy user/assistant turns into a compact one-time seed block when migrating a #sessionId to Pi.
 */
export function formatLegacySeedMessages(messages = []) {
  const items = Array.isArray(messages) ? messages.filter((m) => m?.role && String(m?.content || "").trim()) : [];
  if (!items.length) {
    return "";
  }
  const lines = items.map((item) => {
    const label = item.role === "assistant" ? "助手" : "用户";
    return `[${label}] ${String(item.content || "").trim()}`;
  });
  return `[历史会话迁移上下文（早期轮次摘要，供延续话题参考）]\n${lines.join("\n")}`;
}

/**
 * Opens a persistent Pi SessionManager for #sessionId or an in-memory SessionManager for one-off prompts.
 */
export async function openPiSessionManager({ appDataRoot = "", activeSession = null } = {}) {
  const sessionId = Number(activeSession?.id || 0);
  if (!Number.isInteger(sessionId) || sessionId <= 0 || !appDataRoot) {
    return {
      sessionManager: SessionManager.inMemory(),
      sessionFile: "",
      isNewPiSession: true,
      legacySeedText: ""
    };
  }

  const sessionFile = getPiSessionFilePath(appDataRoot, sessionId);
  const sessionDir = path.dirname(sessionFile);
  await fs.promises.mkdir(sessionDir, { recursive: true });

  let existsWithData = false;
  try {
    const stat = await fs.promises.stat(sessionFile);
    existsWithData = stat.isFile() && Number(stat.size || 0) > 0;
  } catch {
    existsWithData = false;
  }

  const sessionManager = SessionManager.open(sessionFile, sessionDir);
  if (activeSession?.name && sessionManager.getSessionName() !== activeSession.name) {
    sessionManager.appendSessionInfo(activeSession.name);
  }

  const legacyMessages = !existsWithData ? await readAiSessionMessages(appDataRoot, sessionId) : [];
  return {
    sessionManager,
    sessionFile,
    isNewPiSession: !existsWithData,
    legacySeedText: formatLegacySeedMessages(legacyMessages)
  };
}
