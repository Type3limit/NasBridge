import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNasOpsPlugin } from '../src/bot/plugins/nasOps.js';

function setup(t = null) {
  const appDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nasops-'));
  t?.after?.(() => fs.rmSync(appDataRoot, { recursive: true, force: true }));
  const replies = [];
  const api = {
    appDataRoot,
    storageRoot: os.tmpdir(),
    signal: null,
    appendLog: async () => {},
    emitProgress: async () => {},
    publishChatReply: async (reply) => { replies.push(reply); return { ok: true }; }
  };
  return { plugin: createNasOpsPlugin(), api, replies, appDataRoot };
}

function seedJobs(appDataRoot, jobs) {
  const jobsDir = path.join(appDataRoot, 'jobs');
  fs.mkdirSync(jobsDir, { recursive: true });
  for (const job of jobs) {
    fs.writeFileSync(path.join(jobsDir, `${job.jobId}.json`), JSON.stringify(job));
  }
}

test('plugin metadata is well-formed', (t) => {
  const { plugin } = setup(t);
  assert.equal(plugin.botId, 'nas.ops');
  assert.ok(plugin.aliases.includes('ops'));
  assert.equal(typeof plugin.execute, 'function');
  assert.ok(plugin.limits.timeoutMs > 0);
});

test('help command returns usage text', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: { parsedArgs: { prompt: 'help' } } }, api);
  assert.match(replies[0].text, /用法：@ops/);
  assert.equal(replies[0].card.type, 'media-result');
  assert.ok(replies[0].card.actions.length >= 3);
});

test('quick command returns one-line style summary with overall status', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: { parsedArgs: { prompt: 'quick' } } }, api);
  assert.match(replies[0].text, /^总体状态：(ok|warn|error)/m);
  assert.match(replies[0].text, /磁盘空间/);
  assert.match(replies[0].text, /主机资源/);
});

test('jobs command scans job store and reports counts', async (t) => {
  const { plugin, api, replies, appDataRoot } = setup(t);
  seedJobs(appDataRoot, [
    { jobId: 'j1', botId: 'video.analyze', status: 'running', phase: 'transcribe', updatedAt: new Date().toISOString() },
    { jobId: 'j2', botId: 'music.control', status: 'succeeded', updatedAt: new Date().toISOString() },
    { jobId: 'j3', botId: 'aria2.downloader', status: 'failed', error: { message: 'boom' }, updatedAt: new Date().toISOString() }
  ]);
  await plugin.execute({ trigger: { parsedArgs: { prompt: 'jobs 5' } } }, api);
  assert.match(replies[0].text, /running=1/);
  assert.match(replies[0].text, /failed=1/);
  assert.match(replies[0].text, /video\.analyze/);
  assert.match(replies[0].text, /err=boom/);
});

test('jobs command without jobs directory does not crash', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: { parsedArgs: { prompt: 'jobs' } } }, api);
  assert.match(replies[0].text, /暂无任务记录/);
});

test('fix command lists repair hints for unhealthy checks', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: { parsedArgs: { prompt: 'fix' } } }, api);
  // In test env whisper/ffmpeg usually missing or present; either way body must be non-empty
  assert.ok(replies[0].text.length > 0);
  assert.equal(replies[0].card.title, 'NAS 修复建议');
});

test('rawText fallback strips mention prefix and parses command', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: { rawText: '@ops quick' } }, api);
  assert.match(replies[0].text, /^总体状态：/m);
});

test('default health report includes extended probes section', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: {} }, api);
  assert.match(replies[0].text, /扩展巡检（nas\.ops）/);
  assert.match(replies[0].text, /Server 可达性/);
});

test('output does not leak local absolute paths', async (t) => {
  const { plugin, api, replies } = setup(t);
  await plugin.execute({ trigger: { parsedArgs: { prompt: 'quick' } } }, api);
  assert.doesNotMatch(replies[0].text, /[A-Za-z]:[\\/]Users/);
  assert.doesNotMatch(replies[0].text, /[A-Za-z]:[\\/]NAS/);
});
