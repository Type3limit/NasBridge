import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadConfiguredBilibiliCookies } from "../../src/bot/tools/bilibiliApi.js";
import { loadPlaywrightCookies, ytDlpCookieArgs } from "../../src/bot/plugins/bilibili.js";

test("saved Bilibili login is available to API, browser and yt-dlp after restart", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bili-auth-"));
  const appDataRoot = path.join(root, ".nas-bot");
  const tempDir = path.join(root, "temp");
  const keys = ["STORAGE_ROOT", "BOT_APP_DATA_DIR_NAME", "BOT_BILIBILI_COOKIE_FILE", "BOT_BILIBILI_COOKIE_HEADER", "BOT_BILIBILI_SESSDATA"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    await fs.mkdir(appDataRoot);
    await fs.mkdir(tempDir);
    await fs.writeFile(path.join(appDataRoot, "bilibili-cookies.json"), JSON.stringify([
      { name: "SESSDATA", value: "test-only-session", domain: ".bilibili.com", path: "/", secure: true, expires: -1 }
    ]));
    process.env.STORAGE_ROOT = root;
    for (const key of keys.slice(1)) delete process.env[key];

    const apiCookies = await loadConfiguredBilibiliCookies();
    assert.ok(apiCookies.some((cookie) => cookie.name === "SESSDATA" && cookie.value === "test-only-session"));
    const browserCookies = await loadPlaywrightCookies("https://www.bilibili.com/", appDataRoot);
    assert.ok(browserCookies.some((cookie) => cookie.name === "SESSDATA" && cookie.value === "test-only-session"));
    const args = await ytDlpCookieArgs(tempDir, appDataRoot);
    assert.equal(args[0], "--cookies");
    const converted = await fs.readFile(args[1], "utf8");
    assert.match(converted, /\tSESSDATA\ttest-only-session/);
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
