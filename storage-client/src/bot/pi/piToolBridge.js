import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeAiToolCall, getAiToolDefinitions } from "../tools/aiToolRuntime.js";

export const BUILTIN_CODING_TOOL_NAMES = ["read", "bash", "edit", "write", "grep", "find", "ls"];

const MAX_TOOL_OUTPUT_CHARS = 32000;
const CONFIRMATION_GATED_KEYS = new Set(["confirmed"]);

/**
 * Resolves the workspace root exposed to Pi coding tools for self-diagnosis and code edits.
 */
export function resolvePiWorkspaceRoot() {
  const configured = String(process.env.AI_PI_WORKSPACE_ROOT || "").trim();
  if (configured) {
    return path.resolve(configured);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, "..", "..", "..", "..");
}

/**
 * Gates Pi's built-in file/bash tools to admins unless explicitly opened via env.
 */
export function canUseCodingTools(context = {}) {
  if (String(process.env.AI_PI_CODING_TOOLS ?? "1").trim() === "0") {
    return false;
  }
  const role = String(context?.requester?.role || "").trim().toLowerCase();
  if (role === "admin") {
    return true;
  }
  return String(process.env.AI_PI_ALLOW_NON_ADMIN_CODING_TOOLS || "").trim() === "1";
}

function createAbortError(message = "job cancelled") {
  return Object.assign(new Error(message), { name: "AbortError" });
}

function linkAbortSignals(primarySignal, secondarySignal) {
  const controller = new AbortController();
  if (primarySignal?.aborted || secondarySignal?.aborted) {
    controller.abort(primarySignal?.reason || secondarySignal?.reason || new Error("aborted"));
    return { signal: controller.signal, dispose: () => {} };
  }
  const onAbort = (sourceSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(sourceSignal?.reason || new Error("aborted"));
    }
  };
  const onPrimary = () => onAbort(primarySignal);
  const onSecondary = () => onAbort(secondarySignal);
  primarySignal?.addEventListener("abort", onPrimary, { once: true });
  secondarySignal?.addEventListener("abort", onSecondary, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      primarySignal?.removeEventListener("abort", onPrimary);
      secondarySignal?.removeEventListener("abort", onSecondary);
    }
  };
}

function normalizeJsonSchemaForPi(schema) {
  if (!schema || typeof schema !== "object") {
    return { type: "object", properties: {} };
  }
  if (Array.isArray(schema)) {
    return schema.map(normalizeJsonSchemaForPi);
  }
  const next = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "type" && Array.isArray(value)) {
      // TypeBox/AJV handles single string type or anyOf reliably; convert union types to anyOf.
      const types = value.filter(Boolean);
      if (types.length === 1) {
        next.type = types[0];
      } else if (types.length > 1) {
        next.anyOf = types.map((t) => ({ type: t }));
      }
      continue;
    }
    if (value && typeof value === "object") {
      next[key] = normalizeJsonSchemaForPi(value);
    } else {
      next[key] = value;
    }
  }
  if (schema.type === "object" && !next.properties) {
    next.properties = {};
  }
  return next;
}

function truncateToolOutput(text = "") {
  const source = String(text || "");
  if (source.length <= MAX_TOOL_OUTPUT_CHARS) {
    return source;
  }
  const omitted = source.length - MAX_TOOL_OUTPUT_CHARS;
  return `${source.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n\n[output truncated: omitted ${omitted} chars]`;
}

function needsExplicitUserConfirmation(toolName = "", input = {}, recoveryGuidance = null) {
  if (!input || input[CONFIRMATION_GATED_KEYS.values().next().value] !== true) {
    return false;
  }
  const confirmedTool = recoveryGuidance?.recoveryAction?.pendingConfirmation?.tool;
  const authorizedByRecovery = recoveryGuidance?.recoveryAction?.mode === "confirmed-tool-call"
    && String(confirmedTool || "") === String(toolName || "");
  if (authorizedByRecovery) {
    return false;
  }
  return ["organize_files", "trash_files", "update_file_metadata", "invoke_video_tag", "tag_storage_video"].includes(toolName);
}

/**
 * Wraps NasBridge domain tools from aiToolRuntime as Pi custom ToolDefinitions.
 */
export function buildPiNasCustomTools({
  api,
  context,
  recentMessages = [],
  recoveryGuidance = null,
  excludedNames = new Set()
} = {}) {
  const definitions = getAiToolDefinitions({ includeDelegatedBots: true });
  return definitions
    .filter((tool) => tool?.name && !excludedNames.has(tool.name))
    .map((tool) => ({
      name: tool.name,
      label: tool.name,
      description: String(tool.description || tool.name).trim(),
      parameters: normalizeJsonSchemaForPi(tool.inputSchema),
      async execute(_toolCallId, params, piSignal, onUpdate) {
        if (api?.signal?.aborted || piSignal?.aborted) {
          throw createAbortError();
        }
        const input = params && typeof params === "object" && !Array.isArray(params) ? params : {};
        if (needsExplicitUserConfirmation(tool.name, input, recoveryGuidance)) {
          const gated = {
            status: "confirmation_required",
            tool: tool.name,
            blocked: true,
            requiresConfirmation: true,
            reason: "首次操作请先不传 confirmed=true（或先 dryRun=true 预览影响范围），向用户展示影响后再在用户确认后执行。"
          };
          return {
            content: [{ type: "text", text: JSON.stringify(gated, null, 2) }],
            details: { tool: tool.name, blocked: true }
          };
        }

        const linked = linkAbortSignals(api?.signal, piSignal);
        const bridgedApi = {
          ...api,
          signal: linked.signal,
          isCancelled: () => Boolean(linked.signal.aborted),
          throwIfCancelled: () => {
            if (linked.signal.aborted) {
              throw createAbortError();
            }
          },
          emitProgress: async (patch = {}) => {
            if (typeof onUpdate === "function" && patch?.label) {
              try {
                onUpdate({
                  content: [{ type: "text", text: String(patch.label) }],
                  details: { phase: patch.phase || "", percent: patch.percent ?? null }
                });
              } catch {
              }
            }
            if (typeof api?.emitProgress === "function") {
              return api.emitProgress(patch);
            }
            return null;
          }
        };

        try {
          const rawOutput = await executeAiToolCall(
            { name: tool.name, input },
            context,
            bridgedApi,
            { recentMessages }
          );
          const text = truncateToolOutput(typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput ?? {}, null, 2));
          return {
            content: [{ type: "text", text }],
            details: { tool: tool.name, ok: true }
          };
        } finally {
          linked.dispose();
        }
      }
    }));
}

/**
 * Computes tool configuration passed to Pi createAgentSession.
 */
export function buildPiSessionToolConfig({
  api,
  context,
  recentMessages = [],
  recoveryGuidance = null
} = {}) {
  const codingEnabled = canUseCodingTools(context);
  const builtInSet = codingEnabled ? new Set(BUILTIN_CODING_TOOL_NAMES) : new Set();
  const customTools = buildPiNasCustomTools({
    api,
    context,
    recentMessages,
    recoveryGuidance,
    excludedNames: builtInSet
  });

  if (codingEnabled) {
    return {
      codingEnabled: true,
      customTools,
      tools: [...BUILTIN_CODING_TOOL_NAMES, ...customTools.map((tool) => tool.name)],
      noTools: undefined
    };
  }
  return {
    codingEnabled: false,
    customTools,
    tools: undefined,
    noTools: "builtin"
  };
}
