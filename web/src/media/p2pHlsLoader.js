export function buildP2pHlsManifestUrl(clientId, hlsId) {
  return `https://p2p-hls.local/manifest/${encodeURIComponent(clientId)}/${encodeURIComponent(hlsId)}/index.m3u8`;
}

export function buildP2pHlsSegmentUrl(clientId, hlsId, segmentName) {
  return `https://p2p-hls.local/segment/${encodeURIComponent(clientId)}/${encodeURIComponent(hlsId)}/${encodeURIComponent(segmentName)}`;
}

export function parseP2pHlsUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "p2p-hls.local") {
      return null;
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0] === "manifest" && parts.length >= 3) {
      return {
        kind: "manifest",
        clientId: decodeURIComponent(parts[1]),
        hlsId: decodeURIComponent(parts[2])
      };
    }
    if (parts[0] === "segment" && parts.length >= 4) {
      return {
        kind: "segment",
        clientId: decodeURIComponent(parts[1]),
        hlsId: decodeURIComponent(parts[2]),
        segmentName: decodeURIComponent(parts.slice(3).join("/"))
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function rewriteP2pHlsManifest(manifestText, clientId, hlsId) {
  return String(manifestText || "")
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return line;
      }
      if (trimmed.startsWith("#EXT-X-MAP:")) {
        return line.replace(/URI="([^"]+)"/, (_match, segmentName) => `URI="${buildP2pHlsSegmentUrl(clientId, hlsId, segmentName)}"`);
      }
      if (trimmed.startsWith("#")) {
        return line;
      }
      return buildP2pHlsSegmentUrl(clientId, hlsId, trimmed);
    })
    .join("\n");
}

function createHlsStats() {
  return {
    aborted: false,
    loaded: 0,
    retry: 0,
    total: 0,
    chunkCount: 0,
    bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 }
  };
}

/**
 * Shared hls.js pLoader + fLoader for P2P DataChannel HLS playback.
 * Serves initialManifest synchronously on the first manifest load, then uses
 * getHlsManifestRefresh whenever hls.js reloads an EVENT playlist in progress.
 */
export function createP2PHlsLoaderClass(p2pInstance, {
  initialManifest = "",
  accessToken = "",
  segmentTimeoutMs = 120_000,
  isDisposed = () => false,
  onEvent,
  onManifestUpdated,
  onSegmentRequest,
  onSegmentProgress,
  onSegmentSuccess,
  onError
} = {}) {
  let pendingInitialManifest = String(initialManifest || "");

  return class P2PHlsLoader {
    constructor() {
      this.aborted = false;
      this.context = null;
      this.stats = createHlsStats();
    }

    load(context, _config, callbacks) {
      this.context = context;
      this.stats = createHlsStats();
      const stats = this.stats;
      stats.loading.start = performance.now();

      (async () => {
        try {
          // Yield a microtask so hls.js finishes loadSource() / MANIFEST_LOADING
          // bookkeeping before callbacks.onSuccess triggers MANIFEST_PARSED.
          await Promise.resolve();
          if (this.aborted || isDisposed()) {
            return;
          }

          onEvent?.(context);
          const parsed = parseP2pHlsUrl(context.url);

          if (!parsed) {
            const response = await fetch(context.url);
            if (!response.ok) {
              throw new Error(`http fallback load failed: ${response.status}`);
            }
            const isText = context.type === "manifest" || context.type === "level" || context.type === "audioTrack";
            const data = isText ? await response.text() : await response.arrayBuffer();
            if (this.aborted || isDisposed()) {
              return;
            }
            const now = performance.now();
            stats.loading.first = now;
            stats.loading.end = now;
            stats.loaded = isText ? data.length : data.byteLength;
            stats.total = stats.loaded;
            stats.chunkCount = Math.max(1, stats.chunkCount);
            callbacks.onSuccess({ url: context.url, data }, stats, context, null);
            return;
          }

          if (parsed.kind === "manifest") {
            let manifestText = "";
            let inProgress = false;
            if (pendingInitialManifest) {
              manifestText = pendingInitialManifest;
              pendingInitialManifest = "";
              inProgress = !manifestText.includes("#EXT-X-ENDLIST");
            } else if (typeof p2pInstance?.getHlsManifestRefresh === "function") {
              const refreshed = await p2pInstance.getHlsManifestRefresh(parsed.clientId, parsed.hlsId, {
                accessToken
              });
              manifestText = String(refreshed?.manifest || "");
              inProgress = Boolean(refreshed?.inProgress);
            } else {
              throw new Error("getHlsManifestRefresh is unavailable");
            }

            if (this.aborted || isDisposed()) {
              return;
            }
            const data = rewriteP2pHlsManifest(manifestText, parsed.clientId, parsed.hlsId);
            const now = performance.now();
            stats.loading.first = now;
            stats.loading.end = now;
            stats.loaded = data.length;
            stats.total = data.length;
            stats.chunkCount = 1;
            onManifestUpdated?.({ manifest: manifestText, inProgress });
            callbacks.onSuccess({ url: context.url, data }, stats, context, null);
            return;
          }

          onSegmentRequest?.(parsed);
          const response = await p2pInstance.getHlsSegment(parsed.clientId, parsed.hlsId, parsed.segmentName, {
            accessToken,
            timeoutMs: segmentTimeoutMs,
            onProgress: (info) => onSegmentProgress?.(parsed, info)
          });
          if (this.aborted || isDisposed()) {
            return;
          }
          const data = await response.blob.arrayBuffer();
          if (this.aborted || isDisposed()) {
            return;
          }
          const now = performance.now();
          stats.loading.first = stats.loading.first || now;
          stats.loading.end = now;
          stats.loaded = data.byteLength;
          stats.total = data.byteLength;
          stats.chunkCount = Math.max(1, stats.chunkCount + 1);
          onSegmentSuccess?.(parsed, data.byteLength);
          callbacks.onSuccess({ url: context.url, data }, stats, context, null);
        } catch (error) {
          const isCancelled = this.aborted
            || isDisposed()
            || error?.cancelled
            || error?.intentionalClose
            || /cancelled|operation cancelled|aborted/i.test(String(error?.message || ""));
          if (isCancelled) {
            stats.aborted = true;
            stats.loading.end = performance.now();
            return;
          }
          const errorText = error?.message || "hls load failed";
          stats.loading.end = performance.now();
          onError?.(errorText, context);
          callbacks.onError({ code: 0, text: errorText }, context, null, stats);
        }
      })();
    }

    abort() {
      this.aborted = true;
      if (this.stats) {
        this.stats.aborted = true;
        this.stats.loading.end = performance.now();
      }
    }

    destroy() {
      this.aborted = true;
    }
  };
}
