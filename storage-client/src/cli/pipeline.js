import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractBilibiliVideoId } from "../bot/tools/bilibiliApi.js";
import { downloadMedia, readMetadata } from "../bot/plugins/bilibili.js";
import { SUMMARY_SYSTEM_PROMPT } from "../bot/plugins/videoAnalyze.js";
import { getDefaultTextModelName, invokeTextModel } from "../bot/tools/llmClient.js";
import { extractAudioWithFfmpeg, readTranscriptAsPlainText, transcribeWithWhisperCpp } from "../bot/tools/whisperTranscribe.js";

export class CliUsageError extends Error {}

// Only the audio track is used, so a low video quality keeps the download small.
const DEFAULT_QUALITY = "360p";

function isBilibiliInput(value = "") {
  return /bilibili\.com|b23\.tv/i.test(value) || Boolean(extractBilibiliVideoId(value));
}

async function fileExists(filePath) {
  return fs.promises.stat(filePath).then((stat) => stat.isFile()).catch(() => false);
}

async function resolveInput(rawInput) {
  const input = String(rawInput || "").trim();
  if (!input) {
    throw new CliUsageError("缺少输入：需要 Bilibili 链接 / BV 号 / 本地音视频文件 / .srt 文件");
  }
  const localPath = path.resolve(input);
  if (await fileExists(localPath)) {
    return { type: /\.srt$/i.test(localPath) ? "srt" : "file", path: localPath };
  }
  if (isBilibiliInput(input)) {
    const url = /^https?:\/\//i.test(input) ? input : `https://www.bilibili.com/video/${extractBilibiliVideoId(input)}`;
    return { type: "bilibili", url };
  }
  throw new CliUsageError(`无法识别的输入（不是存在的文件，也不是 Bilibili 链接/BV 号）: ${input}`);
}

async function preflight(input, options) {
  const problems = [];
  if (input.type !== "srt") {
    const whisperBin = String(process.env.WHISPER_CPP_PATH || "").trim();
    const whisperModel = String(process.env.WHISPER_MODEL_PATH || "").trim();
    if (!whisperBin || !(await fileExists(whisperBin))) {
      problems.push(`WHISPER_CPP_PATH 未设置或文件不存在: ${whisperBin || "(空)"}`);
    }
    if (!whisperModel || !(await fileExists(whisperModel))) {
      problems.push(`WHISPER_MODEL_PATH 未设置或文件不存在: ${whisperModel || "(空)"}`);
    }
  }
  if (!options.transcriptOnly && !options.model && !getDefaultTextModelName()) {
    problems.push("未配置大模型（OPENAI_MODEL / COPILOT_MODEL / XUNFEI_MODEL / ARK_MODEL 等），或使用 --transcript-only");
  }
  if (problems.length) {
    throw new CliUsageError(`配置检查失败:\n  - ${problems.join("\n  - ")}`);
  }
}

function getAppDataRoot() {
  // Same location the bot runtime uses, so the CLI picks up the bot's bilibili login.
  const storageRoot = String(process.env.STORAGE_ROOT || "").trim();
  if (!storageRoot) {
    return "";
  }
  return path.resolve(storageRoot, process.env.BOT_APP_DATA_DIR_NAME || ".nas-bot");
}

async function resolveSystemPrompt(options) {
  if (options.promptFile) {
    const text = await fs.promises.readFile(path.resolve(options.promptFile), "utf-8").catch(() => {
      throw new CliUsageError(`无法读取 --prompt-file: ${options.promptFile}`);
    });
    return text.trim();
  }
  return String(options.prompt || "").trim() || SUMMARY_SYSTEM_PROMPT;
}

/**
 * Bilibili/local media → ffmpeg audio → whisper.cpp transcript → LLM analysis.
 * Progress goes through `reporter`; nothing is written to stdout here.
 */
export async function runPipeline(rawInput, options = {}, { reporter, signal } = {}) {
  const report = reporter || { stage() {}, progress() {}, log() {} };
  const timings = [];
  const timeStage = async (stage, fn) => {
    const startedAt = Date.now();
    try {
      return await fn();
    } finally {
      timings.push({ stage, ms: Date.now() - startedAt });
    }
  };

  const input = await resolveInput(rawInput);
  await preflight(input, options);
  const systemPrompt = options.transcriptOnly ? "" : await resolveSystemPrompt(options);

  const appDataRoot = getAppDataRoot();
  if (input.type === "bilibili" && !appDataRoot && !process.env.BOT_BILIBILI_COOKIE_FILE) {
    report.log("警告: 未设置 STORAGE_ROOT / BOT_BILIBILI_COOKIE_FILE，将以未登录状态访问 Bilibili");
  }

  const outDir = options.out ? path.resolve(options.out) : "";
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "bili-analyze-"));
  const result = {
    ok: true,
    input: { type: input.type, value: input.url || input.path },
    video: null,
    transcript: "",
    srt: "",
    summary: "",
    model: "",
    timings,
    files: {}
  };

  try {
    let mediaPath = input.type === "file" ? input.path : "";
    let title = input.path ? path.basename(input.path, path.extname(input.path)) : "";

    if (input.type === "bilibili") {
      const downloadOptions = {
        page: Number(options.page) > 0 ? Number(options.page) : 0,
        quality: options.quality || DEFAULT_QUALITY,
        nonInteractive: true
      };
      const api = {
        signal,
        appDataRoot,
        storageRoot: process.env.STORAGE_ROOT || "",
        dependencies: { ffmpegPath: process.env.FFMPEG_PATH || "ffmpeg" },
        async emitProgress(payload = {}) {
          report.progress("download", payload.label, payload.percent);
        },
        async appendLog(message) {
          report.log(message);
        },
        throwIfCancelled() {
          if (signal?.aborted) {
            throw Object.assign(new Error("job cancelled"), { name: "AbortError" });
          }
        }
      };

      report.stage("metadata", "读取视频信息");
      const metadata = await timeStage("metadata", () => readMetadata(input.url, workDir, api, downloadOptions));
      title = String(metadata?.title || "").trim() || title;
      result.video = {
        id: String(metadata?.id || extractBilibiliVideoId(input.url) || ""),
        title,
        owner: String(metadata?.owner?.name || metadata?.uploader || ""),
        duration: Number(metadata?.duration || 0),
        url: String(metadata?.webpage_url || input.url),
        page: Number(metadata?.page?.index || downloadOptions.page || 1)
      };

      report.stage("download", `下载 ${title || input.url}`);
      mediaPath = await timeStage("download", () => downloadMedia(input.url, workDir, api, metadata, downloadOptions));
    } else {
      result.video = { id: "", title, owner: "", duration: 0, url: "", page: 0 };
    }

    let srtPath = input.type === "srt" ? input.path : "";
    if (!srtPath) {
      report.stage("audio", "提取音频 (ffmpeg)");
      const extractedWav = await timeStage("audio", () => extractAudioWithFfmpeg(mediaPath, workDir, {
        ffmpegPath: process.env.FFMPEG_PATH,
        signal
      }));
      // ASCII name: whisper.cpp on Windows can fail to open non-ASCII paths (Chinese titles).
      const audioPath = path.join(workDir, "audio.wav");
      await fs.promises.rename(extractedWav, audioPath);

      report.stage("transcribe", "语音转写 (whisper.cpp)");
      srtPath = await timeStage("transcribe", () => transcribeWithWhisperCpp(audioPath, workDir, {
        language: options.language,
        signal
      }));
    }

    result.srt = await fs.promises.readFile(srtPath, "utf-8");
    result.transcript = await readTranscriptAsPlainText(srtPath, { maxChars: Number(options.maxChars) || 0 });
    if (!result.transcript.trim()) {
      throw new Error("转写完成，但没有得到任何文字内容，请检查音轨是否正常");
    }

    const writeOut = async (key, name, content) => {
      const target = path.join(outDir, name);
      await fs.promises.writeFile(target, content, "utf-8");
      result.files[key] = target;
    };
    if (outDir) {
      // Save the transcript before calling the model so a model failure doesn't waste the whisper run.
      await fs.promises.mkdir(outDir, { recursive: true });
      await writeOut("srt", "transcript.srt", result.srt);
      await writeOut("transcript", "transcript.txt", `${result.transcript}\n`);
    }

    if (!options.transcriptOnly) {
      report.stage("analyze", "大模型分析");
      result.model = String(options.model || getDefaultTextModelName() || "");
      const titleHint = title ? `视频标题：${title}\n\n` : "";
      const response = await timeStage("analyze", () => invokeTextModel({
        model: options.model || undefined,
        systemPrompt,
        userPrompt: `${titleHint}以下是视频字幕内容：\n\n${result.transcript}`,
        maxTokens: Number(options.maxTokens) || 1200,
        signal
      }));
      result.summary = String(response?.text || "").trim();
      if (!result.summary) {
        throw new Error("大模型没有返回内容，请检查模型配置");
      }
    }

    if (outDir) {
      if (result.summary) {
        await writeOut("summary", "summary.md", `${result.summary}\n`);
      }
      if (options.keepVideo && input.type === "bilibili" && mediaPath) {
        const target = path.join(outDir, path.basename(mediaPath));
        await fs.promises.copyFile(mediaPath, target);
        result.files.video = target;
      }
      result.files.result = path.join(outDir, "result.json");
      await fs.promises.writeFile(result.files.result, `${JSON.stringify(result, null, 2)}\n`, "utf-8");
    }

    return result;
  } finally {
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
