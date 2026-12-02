#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import dotenv from "dotenv";

const HELP = `用法: bili-analyze <BV号|Bilibili链接|本地音视频文件|.srt> [选项]

下载 Bilibili 视频（或使用本地文件）→ ffmpeg 抽音频 → whisper.cpp 转写台本 → 大模型分析。
结果输出到 stdout，进度/日志输出到 stderr。

选项:
  -p, --page <n>          分P 序号（默认 1）
  -q, --quality <q>       下载画质（默认 360p，只用到音轨）
  -l, --language <code>   whisper 语言（默认 WHISPER_LANGUAGE 或 auto）
      --transcript-only   只转写，不调用大模型
      --prompt <text>     自定义分析用的 system prompt
      --prompt-file <f>   从文件读取 system prompt
  -m, --model <ref>       模型，如 openai::gpt-4o（默认取 .env 配置）
      --max-tokens <n>    大模型最大输出 token（默认 1200）
      --max-chars <n>     台本（输出及送给大模型的部分）最大字符数（默认 120000）
  -o, --out <dir>         保存 transcript.srt / transcript.txt / summary.md / result.json
      --keep-video        配合 --out，同时保存下载的视频
      --json              stdout 输出 JSON（失败时也输出 {"ok":false,...}）
      --env-file <f>      额外加载的 env 文件（优先于 storage-client/.env）
      --quiet             不输出进度
  -h, --help              显示帮助

退出码: 0 成功, 1 运行失败, 2 参数/配置错误, 130 已取消

配置沿用 storage-client/.env: WHISPER_CPP_PATH, WHISPER_MODEL_PATH, FFMPEG_PATH, YT_DLP_PATH,
STORAGE_ROOT（用于找到 bot 的 Bilibili 登录 cookie）, BOT_BILIBILI_COOKIE_FILE, 以及大模型相关变量。`;

const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;
const EXIT_CANCELLED = 130;

function parseCli(argv) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      page: { type: "string", short: "p" },
      quality: { type: "string", short: "q" },
      language: { type: "string", short: "l" },
      "transcript-only": { type: "boolean" },
      prompt: { type: "string" },
      "prompt-file": { type: "string" },
      model: { type: "string", short: "m" },
      "max-tokens": { type: "string" },
      "max-chars": { type: "string" },
      out: { type: "string", short: "o" },
      "keep-video": { type: "boolean" },
      json: { type: "boolean" },
      "env-file": { type: "string" },
      quiet: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });
}

function createReporter(quiet) {
  let lastLine = "";
  let lastPercentBucket = -1;
  const write = (line) => {
    if (!quiet && line !== lastLine) {
      lastLine = line;
      process.stderr.write(`${line}\n`);
    }
  };
  return {
    stage(stage, label) {
      lastPercentBucket = -1;
      write(`[${stage}] ${label}`);
    },
    progress(stage, label, percent) {
      const bucket = Number.isFinite(percent) ? Math.floor(percent / 10) : -1;
      if (bucket === lastPercentBucket) {
        return;
      }
      lastPercentBucket = bucket;
      write(`[${stage}] ${label || ""}${bucket >= 0 ? ` ${percent}%` : ""}`);
    },
    log(message) {
      write(`  · ${message}`);
    }
  };
}

function formatText(result) {
  const parts = [];
  if (result.video?.title) {
    parts.push(`# ${result.video.title}`);
  }
  if (result.summary) {
    parts.push(`## 分析\n\n${result.summary}`);
  }
  parts.push(`## 台本\n\n${result.transcript}`);
  return `${parts.join("\n\n")}\n`;
}

function writeStdout(text) {
  return new Promise((resolve) => process.stdout.write(text, resolve));
}

async function main() {
  let args;
  try {
    args = parseCli(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${HELP}\n`);
    return EXIT_USAGE;
  }
  const { values, positionals } = args;
  if (values.help) {
    await writeStdout(`${HELP}\n`);
    return 0;
  }

  // Load env before importing the pipeline: several bot modules read process.env at import time.
  // dotenv never overrides, so priority is: real env > --env-file > storage-client/.env.
  if (values["env-file"]) {
    const loaded = dotenv.config({ path: path.resolve(values["env-file"]) });
    if (loaded.error) {
      process.stderr.write(`无法读取 --env-file: ${values["env-file"]}\n`);
      return EXIT_USAGE;
    }
  }
  const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  dotenv.config({ path: path.join(packageRoot, ".env") });

  const { runPipeline, CliUsageError } = await import("./pipeline.js");

  const controller = new AbortController();
  const onSignal = () => {
    process.stderr.write("\n收到中断信号，正在取消...\n");
    controller.abort();
    // Fallback if some child process ignores the abort.
    setTimeout(() => process.exit(EXIT_CANCELLED), 10_000);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    if (positionals.length !== 1) {
      throw new CliUsageError(positionals.length ? "一次只能处理一个输入" : `缺少输入\n\n${HELP}`);
    }
    const result = await runPipeline(positionals[0], {
      page: values.page,
      quality: values.quality,
      language: values.language,
      transcriptOnly: values["transcript-only"],
      prompt: values.prompt,
      promptFile: values["prompt-file"],
      model: values.model,
      maxTokens: values["max-tokens"],
      maxChars: values["max-chars"],
      out: values.out,
      keepVideo: values["keep-video"]
    }, { reporter: createReporter(values.quiet), signal: controller.signal });

    await writeStdout(values.json ? `${JSON.stringify(result)}\n` : formatText(result));
    return 0;
  } catch (error) {
    const cancelled = controller.signal.aborted || error?.name === "AbortError";
    const usage = error instanceof CliUsageError;
    const message = cancelled ? "已取消" : String(error?.message || error);
    process.stderr.write(`错误: ${message}\n`);
    if (values.json) {
      await writeStdout(`${JSON.stringify({ ok: false, error: message, cancelled })}\n`);
    }
    return cancelled ? EXIT_CANCELLED : usage ? EXIT_USAGE : EXIT_FAILURE;
  }
}

// Exit explicitly: playwright / keep-alive sockets can otherwise hold the process open.
main().then((code) => process.exit(code));
