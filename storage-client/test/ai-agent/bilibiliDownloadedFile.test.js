import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { detectPrintedFilePath, findNewestDownloadedFile, findReusableImport } from "../../src/bot/plugins/bilibili.js";

test("Bilibili download does not import a temporary cookie file as media", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bili-download-"));
  try {
    const cookieFile = path.join(dir, "bilibili-cookies.txt");
    await fs.writeFile(cookieFile, "test-only-cookie");

    assert.equal(detectPrintedFilePath([cookieFile], dir), "");
    assert.equal(await findNewestDownloadedFile(dir), "");

    const videoFile = path.join(dir, "video [249799].mp4");
    await fs.writeFile(videoFile, "test-only-video");
    await fs.utimes(videoFile, new Date(1000), new Date(1000));
    assert.equal(await findNewestDownloadedFile(dir), videoFile);
    assert.equal(detectPrintedFilePath([videoFile, cookieFile], dir), videoFile);
    assert.equal(detectPrintedFilePath([path.join(dir, "..", "unrelated.mp4")], dir), "");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Bilibili reuse ignores a previously cached cookie file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bili-cache-"));
  const appDataRoot = path.join(root, ".nas-bot");
  const source = "https://www.bilibili.com/bangumi/play/ep249799";
  try {
    await fs.mkdir(appDataRoot);
    await fs.writeFile(path.join(root, "bilibili-cookies.txt"), "test-only-cookie");
    await fs.writeFile(path.join(appDataRoot, "bilibili-cache.json"), JSON.stringify({
      [`source:${source}`]: { relativePath: "bilibili-cookies.txt", mimeType: "text/plain" }
    }));
    const options = { appDataRoot, storageRoot: root, targetFolder: "", source, metadata: {}, downloadOptions: {} };
    assert.equal(await findReusableImport(options), null);

    await fs.writeFile(path.join(root, "video.mp4"), "test-only-video");
    await fs.writeFile(path.join(appDataRoot, "bilibili-cache.json"), JSON.stringify({
      [`source:${source}`]: { relativePath: "video.mp4", mimeType: "video/mp4" }
    }));
    assert.equal((await findReusableImport(options)).relativePath, "video.mp4");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
