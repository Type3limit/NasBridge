/**
 * Helpers for progressive HLS manifest readiness, bounded transcode concurrency,
 * and deduplicated serial background warmup scheduling.
 */

export function parseManifestSegments(manifestText) {
  const segments = [];
  for (const rawLine of String(manifestText || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith("#EXT-X-MAP:")) {
      const match = /URI="([^"]+)"/.exec(line);
      if (match?.[1]) {
        segments.push(match[1]);
      }
      continue;
    }
    if (!line.startsWith("#")) {
      segments.push(line);
    }
  }
  return segments;
}

export function isManifestComplete(manifestText) {
  return String(manifestText || "").includes("#EXT-X-ENDLIST");
}

export function isProgressiveManifestReady(manifestText, minSegments = 2) {
  const threshold = Math.max(1, Number(minSegments) || 2);
  if (isManifestComplete(manifestText)) {
    return parseManifestSegments(manifestText).length > 0;
  }
  return parseManifestSegments(manifestText).length >= threshold;
}

/**
 * Priority async semaphore: interactive playback requests (higher priority)
 * jump ahead of queued background warmup jobs.
 */
export function createPrioritySemaphore(maxConcurrent = 1) {
  const limit = Math.max(1, Math.floor(Number(maxConcurrent) || 1));
  let active = 0;
  let seq = 0;
  const waiters = [];

  async function acquire(priority = 0) {
    if (active < limit) {
      active += 1;
      return;
    }
    await new Promise((resolve) => {
      waiters.push({ priority: Number(priority) || 0, seq: ++seq, resolve });
      waiters.sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq));
    });
    active += 1;
  }

  function release() {
    if (active > 0) {
      active -= 1;
    }
    if (active < limit && waiters.length > 0) {
      const next = waiters.shift();
      next?.resolve();
    }
  }

  return {
    acquire,
    release,
    getStats() {
      return { limit, active, queued: waiters.length };
    }
  };
}

/**
 * Serial deduplicated FIFO queue for background HLS pre-transcoding.
 */
export function createSerialWarmupQueue({ processItem, onError } = {}) {
  const queue = [];
  const pendingKeys = new Set();
  let activeKey = "";
  let running = false;
  let drainResolvers = [];

  async function runLoop() {
    if (running) {
      return;
    }
    running = true;
    try {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) {
          continue;
        }
        activeKey = item.key;
        pendingKeys.delete(item.key);
        try {
          await processItem(item.payload, item.key);
        } catch (error) {
          onError?.(error, item.payload, item.key);
        } finally {
          activeKey = "";
        }
      }
    } finally {
      running = false;
      const resolvers = drainResolvers.splice(0, drainResolvers.length);
      for (const resolve of resolvers) {
        resolve();
      }
    }
  }

  return {
    enqueue(key, payload) {
      const normalizedKey = String(key || "").trim();
      if (!normalizedKey) {
        return false;
      }
      if (pendingKeys.has(normalizedKey) || activeKey === normalizedKey) {
        return false;
      }
      pendingKeys.add(normalizedKey);
      queue.push({ key: normalizedKey, payload });
      void runLoop();
      return true;
    },
    has(key) {
      const normalizedKey = String(key || "").trim();
      return pendingKeys.has(normalizedKey) || activeKey === normalizedKey;
    },
    size() {
      return queue.length;
    },
    isRunning() {
      return running;
    },
    drain() {
      if (!running && queue.length === 0) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        drainResolvers.push(resolve);
      });
    }
  };
}
