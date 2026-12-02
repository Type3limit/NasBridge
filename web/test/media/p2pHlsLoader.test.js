import test from "node:test";
import assert from "node:assert/strict";
import {
  buildP2pHlsManifestUrl,
  buildP2pHlsSegmentUrl,
  createP2PHlsLoaderClass,
  parseP2pHlsUrl,
  rewriteP2pHlsManifest
} from "../../src/media/p2pHlsLoader.js";

test("P2P HLS URL builders and parsers roundtrip cleanly", () => {
  const manifestUrl = buildP2pHlsManifestUrl("client-1", "hls:abc");
  const segmentUrl = buildP2pHlsSegmentUrl("client-1", "hls:abc", "seg-00001.ts");

  assert.deepEqual(parseP2pHlsUrl(manifestUrl), {
    kind: "manifest",
    clientId: "client-1",
    hlsId: "hls:abc"
  });
  assert.deepEqual(parseP2pHlsUrl(segmentUrl), {
    kind: "segment",
    clientId: "client-1",
    hlsId: "hls:abc",
    segmentName: "seg-00001.ts"
  });
  assert.equal(parseP2pHlsUrl("https://example.com/seg.ts"), null);
});

test("rewriteP2pHlsManifest rewrites segment lines and EXT-X-MAP URIs", () => {
  const raw = [
    "#EXTM3U",
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXTINF:4.0,",
    "seg-00000.m4s"
  ].join("\n");

  const rewritten = rewriteP2pHlsManifest(raw, "c1", "h1");
  assert.ok(rewritten.includes('#EXT-X-MAP:URI="https://p2p-hls.local/segment/c1/h1/init.mp4"'));
  assert.ok(rewritten.includes("https://p2p-hls.local/segment/c1/h1/seg-00000.m4s"));
});

test("P2PHlsLoader uses initialManifest once then polls getHlsManifestRefresh", async () => {
  let refreshCalls = 0;
  const manifestUpdates = [];
  const progressEvents = [];
  const p2pMock = {
    async getHlsManifestRefresh(clientId, hlsId) {
      refreshCalls += 1;
      assert.equal(clientId, "c1");
      assert.equal(hlsId, "h1");
      return {
        hlsId,
        inProgress: false,
        manifest: "#EXTM3U\n#EXTINF:4,\nseg-00000.ts\n#EXTINF:4,\nseg-00001.ts\n#EXT-X-ENDLIST\n"
      };
    },
    async getHlsSegment(clientId, hlsId, segmentName, opts) {
      assert.equal(clientId, "c1");
      assert.equal(hlsId, "h1");
      assert.equal(segmentName, "seg-00000.ts");
      opts?.onProgress?.({ loaded: 2, total: 4 });
      const bytes = new Uint8Array([1, 2, 3, 4]);
      opts?.onProgress?.({ loaded: 4, total: 4 });
      return {
        blob: { arrayBuffer: async () => bytes.buffer }
      };
    }
  };

  const Loader = createP2PHlsLoaderClass(p2pMock, {
    initialManifest: "#EXTM3U\n#EXTINF:4,\nseg-00000.ts\n",
    onManifestUpdated: (info) => manifestUpdates.push(info),
    onSegmentProgress: (parsed, info) => progressEvents.push({ segmentName: parsed.segmentName, ...info })
  });

  const manifestUrl = buildP2pHlsManifestUrl("c1", "h1");
  const loadPromise = (url, type) => new Promise((resolve, reject) => {
    const loader = new Loader();
    loader.load({ url, type }, {}, {
      onSuccess: (resp, _stats, _ctx, networkDetails) => resolve({ resp, networkDetails }),
      onError: (err) => reject(new Error(err.text))
    });
  });

  const first = await loadPromise(manifestUrl, "manifest");
  assert.equal(refreshCalls, 0);
  assert.ok(first.resp.data.includes("https://p2p-hls.local/segment/c1/h1/seg-00000.ts"));

  const second = await loadPromise(manifestUrl, "level");
  assert.equal(refreshCalls, 1);
  assert.ok(second.resp.data.includes("seg-00001.ts"));
  assert.ok(second.resp.data.includes("#EXT-X-ENDLIST"));

  assert.deepEqual(manifestUpdates, [
    { manifest: "#EXTM3U\n#EXTINF:4,\nseg-00000.ts\n", inProgress: true },
    { manifest: "#EXTM3U\n#EXTINF:4,\nseg-00000.ts\n#EXTINF:4,\nseg-00001.ts\n#EXT-X-ENDLIST\n", inProgress: false }
  ]);

  const seg = await loadPromise(buildP2pHlsSegmentUrl("c1", "h1", "seg-00000.ts"), "fragment");
  assert.equal(seg.resp.data.byteLength, 4);
  assert.equal(seg.networkDetails, null);
  assert.deepEqual(progressEvents, [
    { segmentName: "seg-00000.ts", loaded: 2, total: 4 },
    { segmentName: "seg-00000.ts", loaded: 4, total: 4 }
  ]);
});

test("P2PHlsLoader yields asynchronously before invoking initialManifest callback", async () => {
  const Loader = createP2PHlsLoaderClass({}, {
    initialManifest: "#EXTM3U\n#EXTINF:4,\nseg-00000.ts\n#EXT-X-ENDLIST\n"
  });
  const manifestUrl = buildP2pHlsManifestUrl("c1", "h-sync");
  let settledSync = false;
  let completed;
  const loader = new Loader();
  const promise = new Promise((resolve, reject) => {
    loader.load({ url: manifestUrl, type: "manifest" }, {}, {
      onSuccess: (resp) => {
        settledSync = true;
        resolve(resp);
      },
      onError: (err) => reject(new Error(err.text))
    });
  });
  assert.equal(settledSync, false, "onSuccess must not run synchronously inside load()");
  completed = await promise;
  assert.equal(settledSync, true);
  assert.ok(completed.data.includes("seg-00000.ts"));
});
