import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { resolveAiHarnessMode } from "../../src/bot/plugins/ai-chat.js";
import { appendAiSessionTurn, createAiSession, deleteAiSession } from "../../src/bot/plugins/ai-chat/services/aiSessions.js";
import { resolvePiModelConfig } from "../../src/bot/pi/piModelAdapter.js";
import { getPiSessionFilePath, openPiSessionManager } from "../../src/bot/pi/piSessionStore.js";
import {
  BUILTIN_CODING_TOOL_NAMES,
  buildPiSessionToolConfig,
  canUseCodingTools,
  resolvePiWorkspaceRoot
} from "../../src/bot/pi/piToolBridge.js";
import { createPiUiBridge } from "../../src/bot/pi/piUiBridge.js";
import { runPiAiChat } from "../../src/bot/pi/runPiAiChat.js";
import { getProviderConnectionConfig } from "../../src/bot/tools/llmClient.js";

async function withEnv(vars, fn) {
  const previous = new Map();
  for (const [key, value] of Object.entries(vars)) {
    previous.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
    if (value === undefined || value === null) {
      delete process.env[key];
    } else {
      process.env[key] = String(value);
    }
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nas-pi-harness-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("resolveAiHarnessMode defaults to pi and honors legacy switch", async () => {
  await withEnv({ AI_HARNESS: undefined }, async () => {
    assert.equal(resolveAiHarnessMode(), "pi");
  });
  await withEnv({ AI_HARNESS: "LEGACY" }, async () => {
    assert.equal(resolveAiHarnessMode(), "legacy");
  });
  await withEnv({ AI_HARNESS: "pi" }, async () => {
    assert.equal(resolveAiHarnessMode(), "pi");
  });
});

test("getProviderConnectionConfig & resolvePiModelConfig normalize endpoints and register model", async () => {
  await withEnv({
    AI_PROVIDER: "openai",
    OPENAI_BASE_URL: "http://127.0.0.1:3425/v1/chat/completions",
    OPENAI_API_KEY: "test-key-openai",
    OPENAI_MODEL: "devin/swe-2-1",
    OPENAI_CONTEXT_LIMIT: "262144",
    COPILOT_API_BASE_URL: undefined,
    ARK_BASE_URL: undefined,
    XUNFEI_BASE_URL: undefined
  }, async () => {
    const conn = getProviderConnectionConfig("", "text");
    assert.equal(conn.provider, "openai");
    assert.equal(conn.modelId, "devin/swe-2-1");
    assert.equal(conn.baseUrl, "http://127.0.0.1:3425/v1");
    assert.equal(conn.contextLimit, 262144);

    const cfg = resolvePiModelConfig({});
    assert.equal(cfg.modelRef, "openai::devin/swe-2-1");
    assert.equal(cfg.model.baseUrl, "http://127.0.0.1:3425/v1");
    assert.equal(cfg.model.api, "openai-completions");
    assert.equal(cfg.model.contextWindow, 262144);
    assert.equal(cfg.model.compat?.supportsDeveloperRole, false);
    assert.equal(cfg.model.compat?.supportsStore, false);
    assert.equal(await cfg.authStorage.getApiKey("openai"), "test-key-openai");
  });
});

test("piToolBridge gates built-in coding tools by role and preserves NAS custom tools", async () => {
  await withEnv({ AI_PI_CODING_TOOLS: "1", AI_PI_ALLOW_NON_ADMIN_CODING_TOOLS: undefined }, async () => {
    assert.equal(canUseCodingTools({ requester: { role: "admin" } }), true);
    assert.equal(canUseCodingTools({ requester: { role: "user" } }), false);

    const adminCfg = buildPiSessionToolConfig({
      api: { listBots: () => [] },
      context: { requester: { role: "admin" } }
    });
    assert.equal(adminCfg.codingEnabled, true);
    for (const toolName of BUILTIN_CODING_TOOL_NAMES) {
      assert.ok(adminCfg.tools.includes(toolName), `expected built-in ${toolName} for admin`);
    }
    assert.ok(adminCfg.customTools.some((t) => t.name === "search_web"));
    assert.ok(adminCfg.customTools.some((t) => t.name === "list_storage_files"));

    const userCfg = buildPiSessionToolConfig({
      api: { listBots: () => [] },
      context: { requester: { role: "user" } }
    });
    assert.equal(userCfg.codingEnabled, false);
    assert.equal(userCfg.noTools, "builtin");
    assert.equal(userCfg.tools, undefined);
    assert.ok(userCfg.customTools.some((t) => t.name === "search_web"));

    // Verify JSON schema union types (download_yyets_episodes.episodes.items) were normalized cleanly.
    const yyetsTool = adminCfg.customTools.find((t) => t.name === "download_yyets_episodes");
    assert.ok(Array.isArray(yyetsTool?.parameters?.properties?.episodes?.items?.anyOf));

    // Verify confirmed=true without recovery context is safely blocked.
    const trashTool = adminCfg.customTools.find((t) => t.name === "trash_files");
    const gated = await trashTool.execute("tc_1", { paths: ["a.txt"], confirmed: true }, undefined, undefined);
    assert.equal(gated.details?.blocked, true);
    assert.match(gated.content[0].text, /confirmation_required/);
  });

  const workspaceRoot = resolvePiWorkspaceRoot();
  assert.ok(workspaceRoot.endsWith("NasBridge"));
});

test("piSessionStore persists #id JSONL, seeds legacy turns once, and deletes cleanly", async () => {
  await withTempDir(async (dir) => {
    const appDataRoot = path.join(dir, ".nas-bot");
    const mem = await openPiSessionManager({ appDataRoot, activeSession: null });
    assert.equal(mem.sessionFile, "");
    assert.equal(mem.legacySeedText, "");

    const session = await createAiSession(appDataRoot, "测试会话");
    await appendAiSessionTurn(appDataRoot, session, "之前问过的问题", "之前的回答");

    const openedFirst = await openPiSessionManager({ appDataRoot, activeSession: session });
    assert.equal(openedFirst.isNewPiSession, true);
    assert.match(openedFirst.legacySeedText, /之前问过的问题/);
    assert.match(openedFirst.legacySeedText, /之前的回答/);
    assert.equal(openedFirst.sessionFile, getPiSessionFilePath(appDataRoot, session.id));
    openedFirst.sessionManager.appendMessage({
      role: "user",
      content: [{ type: "text", text: "第一句Pi消息" }],
      timestamp: Date.now()
    });
    openedFirst.sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "第一句Pi回复" }],
      api: "openai-completions",
      provider: "openai",
      model: "devin/swe-2-1",
      usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "stop",
      timestamp: Date.now()
    });

    const openedSecond = await openPiSessionManager({ appDataRoot, activeSession: session });
    assert.equal(openedSecond.isNewPiSession, false);
    assert.equal(openedSecond.legacySeedText, "");

    await deleteAiSession(appDataRoot, session.id);
    await assert.rejects(() => fs.stat(openedFirst.sessionFile));
  });
});

test("piUiBridge emits star-map progress, throttled streaming cards, audits, and final stats", async () => {
  const progressEvents = [];
  const transientReplies = [];
  const audits = [];
  const logs = [];

  const bridge = createPiUiBridge({
    api: {
      jobId: "botjob_pi_test",
      emitProgress: async (patch) => progressEvents.push(patch),
      publishTransientChatReply: async (payload) => transientReplies.push(payload),
      recordAuditEvent: async (ev) => audits.push(ev),
      appendLog: async (line) => logs.push(line)
    },
    replyMessageId: "bot-status:botjob_pi_test",
    mode: "text",
    provider: "openai",
    modelId: "devin/swe-2-1",
    modelRef: "openai::devin/swe-2-1",
    contextLimit: 262144,
    intentText: "帮我检查一下",
    minPublishIntervalMs: 0
  });

  bridge.onEvent({ type: "agent_start" });
  bridge.onEvent({ type: "turn_start" });
  bridge.onEvent({
    type: "tool_execution_start",
    toolCallId: "tc_1",
    toolName: "list_storage_files",
    args: { query: "晴天" }
  });
  bridge.onEvent({
    type: "tool_execution_end",
    toolCallId: "tc_1",
    toolName: "list_storage_files",
    result: { content: [{ type: "text", text: "{\"count\":1}" }] },
    isError: false
  });
  bridge.onEvent({ type: "turn_start" });
  bridge.onEvent({ type: "message_start", message: { role: "assistant" } });
  bridge.onEvent({
    type: "message_update",
    message: { role: "assistant" },
    assistantMessageEvent: { type: "text_delta", delta: "已经找到，" }
  });
  bridge.onEvent({
    type: "message_update",
    message: { role: "assistant" },
    assistantMessageEvent: { type: "text_delta", delta: "共 1 个文件。" }
  });
  bridge.onEvent({
    type: "message_end",
    message: {
      role: "assistant",
      model: "devin/swe-2-1",
      content: [{ type: "text", text: "已经找到，共 1 个文件。" }],
      usage: { input: 320, cacheRead: 80, cacheWrite: 0, output: 18, totalTokens: 418, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
    }
  });
  await bridge.flush();

  assert.ok(progressEvents.some((p) => p.graphState?.activeNode === "textPlan"));
  assert.ok(progressEvents.some((p) => p.graphState?.activeNode === "textTools"));
  assert.equal(audits.length, 1);
  assert.equal(audits[0].name, "list_storage_files");
  assert.equal(audits[0].status, "completed");
  assert.ok(transientReplies.length >= 2);
  assert.equal(transientReplies.at(-1).text, "已经找到，共 1 个文件。");
  assert.equal(transientReplies.at(-1).card.type, "ai-answer");
  assert.equal(transientReplies.at(-1).card.status, "running");

  const finalPayload = bridge.buildAnswerCardPayload("已经找到，共 1 个文件。", { id: 3, name: "排障" });
  assert.equal(finalPayload.card.type, "ai-answer");
  assert.equal(finalPayload.card.status, "succeeded");
  assert.match(finalPayload.card.subtitle, /上下文 400\/262144/);
  assert.match(finalPayload.card.subtitle, /会话 #3 · 排障/);
});

test("runPiAiChat short-circuits slash commands like /new without invoking LLM", async () => {
  await withTempDir(async (dir) => {
    const appDataRoot = path.join(dir, ".nas-bot");
    const published = [];
    const result = await runPiAiChat({
      jobId: "botjob_cmd_1",
      botId: "ai.chat",
      trigger: { type: "mention", rawText: "@ai /new 测试Pi会话", parsedArgs: {} },
      requester: { userId: "admin1", displayName: "管理员", role: "admin" },
      chat: { hostClientId: "c1", dayKey: "2026-12-03", historyPath: ".nas-chat-room/history/2026-12-03.jsonl" },
      attachments: []
    }, {
      jobId: "botjob_cmd_1",
      botId: "ai.chat",
      storageRoot: dir,
      appDataRoot,
      signal: new AbortController().signal,
      throwIfCancelled: () => {},
      appendLog: async () => {},
      emitProgress: async () => {},
      listBots: () => [],
      publishChatReply: async (msg) => {
        published.push(msg);
        return msg;
      }
    });

    assert.equal(published.length, 1);
    assert.match(result.chatReply.text, /测试Pi会话/);
  });
});
