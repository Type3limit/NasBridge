import test from "node:test";
import assert from "node:assert/strict";
import {
  createPrioritySemaphore,
  createSerialWarmupQueue,
  isManifestComplete,
  isProgressiveManifestReady,
  parseManifestSegments
} from "../../src/hls/progressiveHelpers.js";

test("parseManifestSegments and progressive readiness handle in-progress and finished playlists", () => {
  const partialOneSeg = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-PLAYLIST-TYPE:EVENT",
    "#EXTINF:4.0,",
    "seg-00000.ts"
  ].join("\n");

  const partialTwoSegs = `${partialOneSeg}\n#EXTINF:4.0,\nseg-00001.ts\n`;
  const shortFinished = `${partialOneSeg}\n#EXT-X-ENDLIST\n`;

  assert.deepEqual(parseManifestSegments(partialOneSeg), ["seg-00000.ts"]);
  assert.equal(isManifestComplete(partialTwoSegs), false);
  assert.equal(isProgressiveManifestReady(partialOneSeg, 2), false);
  assert.equal(isProgressiveManifestReady(partialTwoSegs, 2), true);
  assert.equal(isManifestComplete(shortFinished), true);
  assert.equal(isProgressiveManifestReady(shortFinished, 2), true);
});

test("parseManifestSegments parses EXT-X-MAP init uri", () => {
  const fmp4 = [
    "#EXTM3U",
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXTINF:4.0,",
    "seg-00000.m4s"
  ].join("\n");
  assert.deepEqual(parseManifestSegments(fmp4), ["init.mp4", "seg-00000.m4s"]);
});

test("createPrioritySemaphore enforces concurrency limit and prioritizes interactive work", async () => {
  const sem = createPrioritySemaphore(1);
  const order = [];

  await sem.acquire(0);
  order.push("first-acquired");

  const bgTask = (async () => {
    await sem.acquire(0);
    order.push("background");
    sem.release();
  })();

  const interactiveTask = (async () => {
    await sem.acquire(10);
    order.push("interactive");
    sem.release();
  })();

  assert.equal(sem.getStats().queued, 2);
  sem.release();

  await Promise.all([bgTask, interactiveTask]);
  assert.deepEqual(order, ["first-acquired", "interactive", "background"]);
  assert.equal(sem.getStats().active, 0);
});

test("createSerialWarmupQueue deduplicates active/queued items and executes serially", async () => {
  const events = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const queue = createSerialWarmupQueue({
    async processItem(payload, key) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push(`start:${key}`);
      await new Promise((r) => setTimeout(r, 15));
      events.push(`done:${payload.name}`);
      inFlight -= 1;
    }
  });

  assert.equal(queue.enqueue("a.mp4", { name: "a.mp4" }), true);
  assert.equal(queue.enqueue("a.mp4", { name: "a.mp4" }), false); // duplicate while active/pending
  assert.equal(queue.enqueue("b.mp4", { name: "b.mp4" }), true);
  assert.equal(queue.enqueue("b.mp4", { name: "b.mp4" }), false); // duplicate while queued

  await queue.drain();

  assert.equal(maxInFlight, 1);
  assert.deepEqual(events, ["start:a.mp4", "done:a.mp4", "start:b.mp4", "done:b.mp4"]);
});
