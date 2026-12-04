import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectAiAgentHealth, formatHealthReport } from "../capabilities/health.js";
import { readAiModelSettings } from "./ai-chat/services/modelSettings.js";
import { createBotPlugin } from "./base.js";

const MAX_JOB_SCAN = 200;

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

function extractPrompt(context = {}) {
  const prompt = context?.trigger?.parsedArgs?.prompt;
  if (typeof prompt === "string" && prompt.trim()) {
    return prompt.trim();
  }
  return String(context?.trigger?.rawText || "").trim();
}

function parseOpsCommand(rawPrompt = "") {
  // Mentions like "@ops ..." may still be present when invoked via rawText;
  // strip only a leading @mention token, not the command itself.
  const text = String(rawPrompt || "").trim().replace(/^@\S+\s*/, "").trim();
  if (!text || /^(?:help|帮助|usage|用法|\?)$/i.test(text)) {
    return { type: text ? "help" : "health" };
  }
  if (/^(?:health|健康|体检|巡检|doctor)$/i.test(text)) {
    return { type: "health" };
  }
  if (/^(?:quick|status|状态|摘要)$/i.test(text)) {
    return { type: "quick" };
  }
  const jobsMatch = text.match(/^(?:jobs|任务|队列)(?:\s+(\d+))?$/i);
  if (jobsMatch) {
    return { type: "jobs", limit: Math.max(1, Math.min(20, Number(jobsMatch[1] || 5))) };
  }
  if (/^(?:fix|fixes|修复|建议|repair)$/i.test(text)) {
    return { type: "fixes" };
  }
  return { type: "health" };
}

function formatBytes(bytes = 0) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n < 0) {
    return "unknown";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(n === 0 ? 0 : Math.log2(n) / 10), units.length - 1);
  return `${(n / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function redact(text = "") {
  return String(text || "")
    .replace(/[A-Za-z]:[\\/][^\s,;"'{}[\]]+/g, "[local-path]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[redacted]")
    .replace(/https?:\/\/\S+/gi, (url) => url.replace(/([?&](?:sig|token|key|auth|session|pwd|password)=)[^&\s]*/gi, "$1[redacted]"));
}

async function probeServerReachability() {
  const baseUrl = String(process.env.SERVER_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return { status: "warn", line: "SERVER_BASE_URL 未配置（storage-client 正常不会这样）" };
  }
  try {
    const response = await fetch(baseUrl, { signal: AbortSignal.timeout(4000) });
    return {
      status: response.status < 500 ? "ok" : "error",
      line: `server 可达 http=${response.status}`
    };
  } catch (error) {
    return { status: "error", line: `server 不可达：${redact(error?.message || error)}` };
  }
}

async function probeDiskSpace(storageRoot = "") {
  const root = String(storageRoot || "").trim();
  if (!root) {
    return { status: "warn", line: "storage root 未配置" };
  }
  try {
    const stat = await fs.promises.statfs(root);
    const total = Number(stat.blocks) * Number(stat.bsize);
    const free = Number(stat.bavail) * Number(stat.bsize);
    const usedPercent = total > 0 ? Math.round(((total - free) / total) * 100) : 0;
    const status = usedPercent >= 95 ? "error" : usedPercent >= 85 ? "warn" : "ok";
    return {
      status,
      line: `磁盘 total=${formatBytes(total)} free=${formatBytes(free)} used=${usedPercent}%`,
      total,
      free,
      usedPercent
    };
  } catch (error) {
    return { status: "warn", line: `磁盘信息读取失败：${redact(error?.message || error)}` };
  }
}

function probeHost() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedPercent = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0;
  const uptimeHours = Math.round(os.uptime() / 3600);
  return {
    status: usedPercent >= 95 ? "warn" : "ok",
    line: `主机 mem=${formatBytes(totalMem - freeMem)}/${formatBytes(totalMem)} (${usedPercent}%) uptime=${uptimeHours}h node=${process.version}`
  };
}

async function scanJobs(api = {}, { limit = 5 } = {}) {
  const jobsDir = path.join(api.appDataRoot || "", "jobs");
  const entries = await fs.promises.readdir(jobsDir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) {
      continue;
    }
    const absolutePath = path.join(jobsDir, entry.name);
    const stat = await fs.promises.stat(absolutePath).catch(() => null);
    if (stat) {
      files.push({ absolutePath, mtimeMs: stat.mtimeMs });
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const jobs = [];
  for (const file of files.slice(0, MAX_JOB_SCAN)) {
    try {
      const job = JSON.parse(await fs.promises.readFile(file.absolutePath, "utf8"));
      jobs.push({
        jobId: String(job?.jobId || ""),
        botId: String(job?.botId || ""),
        status: String(job?.status || "unknown"),
        phase: String(job?.phase || ""),
        error: redact(String(job?.error?.message || "").trim()).slice(0, 120),
        updatedAt: String(job?.updatedAt || job?.finishedAt || job?.createdAt || "")
      });
    } catch {
    }
  }
  const counts = { queued: 0, running: 0, failed: 0, succeeded: 0, cancelled: 0 };
  for (const job of jobs) {
    if (job.status in counts) {
      counts[job.status] += 1;
    }
  }
  return { jobs: jobs.slice(0, Math.max(1, limit)), counts, scanned: jobs.length };
}

function buildCard({ status = "info", title = "NAS 运维巡检", subtitle = "", body = "", actions = [] } = {}) {
  return {
    type: "media-result",
    status,
    title,
    subtitle,
    body,
    progress: null,
    imageUrl: "",
    imageAlt: title,
    sourceLabel: "",
    sourceUrl: "",
    actions: Array.isArray(actions) ? actions : []
  };
}

function buildInvokeBotAction(label = "", rawText = "", botId = "nas.ops") {
  return {
    type: "invoke-bot",
    label: String(label || "").trim(),
    botId,
    rawText: String(rawText || "").trim()
  };
}

const COMMON_ACTIONS = [
  buildInvokeBotAction("完整巡检", "health"),
  buildInvokeBotAction("修复建议", "fix"),
  buildInvokeBotAction("最近任务", "jobs 5")
];

// ──────────────────────────────────────────────
// Plugin
// ──────────────────────────────────────────────

export function createNasOpsPlugin() {
  return createBotPlugin({
    botId: "nas.ops",
    displayName: "NAS 运维巡检",
    aliases: ["ops", "nasops", "巡检", "运维", "doctor"],
    description: "NAS 系统巡检 Bot：聚合健康检查、服务可达性、磁盘/内存、Bot 任务队列状态，并给出可执行的修复建议。",
    capabilities: ["nas.health", "nas.jobs", "nas.selfheal-advise", "reply.chat"],
    permissions: {
      replyChat: true,
      publishJobEvents: true,
      readChatHistory: true,
      outboundHttp: true
    },
    limits: {
      maxConcurrentJobs: 2,
      timeoutMs: 3 * 60 * 1000
    },
    async execute(context, api) {
      const command = parseOpsCommand(extractPrompt(context));
      await api.appendLog(`nas.ops command: ${JSON.stringify(command)}`);
      await api.emitProgress({ phase: "collecting", label: "采集系统状态", percent: 20 });

      if (command.type === "help") {
        const body = [
          "用法：@ops <命令>",
          "",
          "- health / 巡检：完整健康检查（默认）",
          "- quick / 状态：一行式状态摘要",
          "- jobs [N] / 任务：最近 N 个 bot 任务状态",
          "- fix / 修复：当前告警的可执行修复建议",
          "- help / 帮助：本说明",
          "",
          "示例：@ops 巡检、@ops jobs 10、@ops fix"
        ].join("\n");
        return {
          chatReply: await api.publishChatReply({
            text: body,
            card: buildCard({ status: "info", title: "NAS 运维巡检 · 用法", body, actions: COMMON_ACTIONS })
          }),
          importedFiles: [],
          artifacts: [{ type: "nas-ops-help" }]
        };
      }

      if (command.type === "jobs") {
        const { jobs, counts, scanned } = await scanJobs(api, { limit: command.limit });
        const lines = jobs.length
          ? jobs.map((job) => `- [${job.status}] ${job.botId} ${job.jobId}${job.phase ? ` phase=${job.phase}` : ""}${job.error ? ` err=${job.error}` : ""}`)
          : ["暂无任务记录。"];
        const body = [
          `任务统计（最近扫描 ${scanned} 个）：running=${counts.running} queued=${counts.queued} failed=${counts.failed} succeeded=${counts.succeeded}`,
          "",
          ...lines
        ].join("\n");
        return {
          chatReply: await api.publishChatReply({
            text: body,
            card: buildCard({
              status: counts.failed > 0 ? "info" : "succeeded",
              title: "Bot 任务队列",
              subtitle: `running=${counts.running} queued=${counts.queued} failed=${counts.failed}`,
              body,
              actions: COMMON_ACTIONS
            })
          }),
          importedFiles: [],
          artifacts: [{ type: "nas-ops-jobs", counts }]
        };
      }

      // Shared collection pipeline
      const modelSettings = await readAiModelSettings(api.appDataRoot);
      const [health, serverProbe, diskProbe] = await Promise.all([
        collectAiAgentHealth(api, { modelSettings, signal: api.signal }),
        probeServerReachability(),
        probeDiskSpace(api.storageRoot)
      ]);
      const hostProbe = probeHost();
      await api.emitProgress({ phase: "reporting", label: "生成巡检报告", percent: 70 });

      const extraProbes = [
        { label: "Server 可达性", ...serverProbe },
        { label: "磁盘空间", ...diskProbe },
        { label: "主机资源", ...hostProbe }
      ];
      const extraWorst = extraProbes.some((p) => p.status === "error")
        ? "error"
        : extraProbes.some((p) => p.status === "warn") ? "warn" : "ok";
      const overall = health.overall === "error" || extraWorst === "error"
        ? "error"
        : health.overall === "warn" || extraWorst === "warn" ? "warn" : "ok";
      const extraLines = extraProbes.map((p) => `- [${p.status}] ${p.label}: ${p.line}`);

      if (command.type === "quick") {
        const warns = (health.checks || []).filter((c) => c.status !== "ok");
        const body = [
          `总体状态：${overall}`,
          ...extraLines,
          warns.length
            ? `告警项：${warns.map((c) => `${c.label}(${c.status})`).join("、")}`
            : "全部依赖检查通过。",
          "",
          "发送 @ops 巡检 查看完整报告，@ops fix 查看修复建议。"
        ].join("\n");
        return {
          chatReply: await api.publishChatReply({
            text: body,
            card: buildCard({
              status: overall === "error" ? "failed" : overall === "warn" ? "info" : "succeeded",
              title: "NAS 状态速览",
              subtitle: `overall=${overall}`,
              body,
              actions: COMMON_ACTIONS
            })
          }),
          importedFiles: [],
          artifacts: [{ type: "nas-ops-quick", overall }]
        };
      }

      if (command.type === "fixes") {
        const unhealthy = (health.checks || []).filter((c) => c.status !== "ok");
        const hints = [];
        for (const check of unhealthy) {
          const hint = redact(String(check.repairHint || "").trim());
          hints.push(`- [${check.status}] ${check.label}：${redact(check.detail || "")}${hint ? `\n  修复：${hint}` : "\n  修复：暂无自动建议，查看日志或手动检查"}`);
        }
        for (const probe of extraProbes) {
          if (probe.status === "ok") {
            continue;
          }
          if (probe.label === "磁盘空间" && diskProbe.usedPercent >= 85) {
            hints.push(`- [${probe.status}] 磁盘空间：${probe.line}\n  修复：可用 @ai 整理/清理库内大文件，或发送「找大于 1GB 的旧文件」给 AI 助手`);
          } else if (probe.label === "Server 可达性") {
            hints.push(`- [${probe.status}] Server 可达性：${probe.line}\n  修复：确认 server 进程在运行（npm run dev / deploy:start），并检查 SERVER_BASE_URL 端口`);
          } else {
            hints.push(`- [${probe.status}] ${probe.label}：${probe.line}`);
          }
        }
        const body = hints.length
          ? hints.join("\n")
          : "当前没有需要修复的告警项，系统状态良好。";
        return {
          chatReply: await api.publishChatReply({
            text: body,
            card: buildCard({
              status: hints.length ? "info" : "succeeded",
              title: "NAS 修复建议",
              subtitle: hints.length ? `${hints.length} 项待处理` : "无告警",
              body,
              actions: COMMON_ACTIONS
            })
          }),
          importedFiles: [],
          artifacts: [{ type: "nas-ops-fixes", count: hints.length }]
        };
      }

      // Default: full health report
      const baseReport = formatHealthReport(health);
      const body = [
        baseReport,
        "",
        "── 扩展巡检（nas.ops）──",
        ...extraLines
      ].join("\n");
      return {
        chatReply: await api.publishChatReply({
          text: body,
          card: buildCard({
            status: overall === "error" ? "failed" : overall === "warn" ? "info" : "succeeded",
            title: "NAS 运维巡检报告",
            subtitle: `overall=${overall}`,
            body,
            actions: COMMON_ACTIONS
          })
        }),
        importedFiles: [],
        artifacts: [{ type: "nas-ops-health", overall, health }]
      };
    }
  });
}
