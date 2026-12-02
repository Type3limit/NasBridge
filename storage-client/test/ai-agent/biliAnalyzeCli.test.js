import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CliUsageError, runPipeline } from "../../src/cli/pipeline.js";

test("bili-analyze reads an .srt input into a plain transcript without whisper or a model", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bili-cli-"));
  try {
    const srtPath = path.join(dir, "talk.srt");
    await fs.writeFile(srtPath, "1\n00:00:00,000 --> 00:00:02,000\n大家好\n\n2\n00:00:02,000 --> 00:00:04,000\n今天聊聊 NAS\n");
    const outDir = path.join(dir, "out");
    const result = await runPipeline(srtPath, { transcriptOnly: true, out: outDir });
    assert.equal(result.ok, true);
    assert.equal(result.input.type, "srt");
    assert.equal(result.video.title, "talk");
    assert.equal(result.transcript, "大家好 今天聊聊 NAS");
    assert.equal(result.summary, "");
    assert.equal(await fs.readFile(path.join(outDir, "transcript.txt"), "utf-8"), "大家好 今天聊聊 NAS\n");
    assert.ok(JSON.parse(await fs.readFile(path.join(outDir, "result.json"), "utf-8")).ok);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("bili-analyze rejects input that is neither a file nor a bilibili source", async () => {
  await assert.rejects(runPipeline("definitely-not-a-video", { transcriptOnly: true }), CliUsageError);
});
