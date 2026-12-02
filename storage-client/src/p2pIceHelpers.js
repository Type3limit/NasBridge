export const VIRTUAL_INTERFACE_PATTERN = /(docker|wsl|hyper-v|vethernet|vmware|virtualbox|vboxnet|virbr|br-|meta|mihomo|clash|sing-box|wintun|utun|\btun\d*)/i;

export function normaliseStunUrl(url) {
  const value = String(url || "").trim();
  if (!value) {
    return "";
  }
  return value.includes(":") ? value : `stun:${value}`;
}

export function normaliseTurnUrl(url) {
  const value = String(url || "").trim();
  if (!value) {
    return "";
  }
  return /^turns?:/.test(value) ? value : `turn:${value}`;
}

export function extractCandidateAddress(candidate) {
  const direct = String(candidate?.address || candidate?.ip || "").trim();
  if (direct) {
    return direct;
  }
  const parts = String(candidate?.candidate || "").trim().split(/\s+/);
  return String(parts[4] || "").trim();
}

export function extractCandidateType(candidate) {
  const direct = String(candidate?.type || candidate?.candidateType || "").trim();
  if (direct) {
    return direct;
  }
  const parts = String(candidate?.candidate || "").trim().split(/\s+/);
  const typeIndex = parts.indexOf("typ");
  return typeIndex >= 0 ? String(parts[typeIndex + 1] || "").trim() : "";
}

export function extractCandidateRelatedAddress(candidate) {
  const direct = String(candidate?.relatedAddress || candidate?.relAddr || "").trim();
  if (direct) {
    return direct;
  }
  const parts = String(candidate?.candidate || "").trim().split(/\s+/);
  const raddrIndex = parts.indexOf("raddr");
  return raddrIndex >= 0 ? String(parts[raddrIndex + 1] || "").trim() : "";
}

export function isLoopbackCandidateAddress(address = "") {
  const value = String(address || "").trim().toLowerCase();
  return value === "127.0.0.1" || value === "::1" || value === "localhost";
}

export function isLinkLocalCandidateAddress(address = "") {
  const value = String(address || "").trim().toLowerCase();
  return value.startsWith("169.254.") || value.startsWith("fe80:");
}

export function isVirtualTunAddress(address = "") {
  const value = String(address || "").trim().toLowerCase();
  return value.startsWith("198.18.");
}

export function collectIgnoredCandidateAddresses(networkInterfaces = {}) {
  const ignored = new Set();
  for (const [name, addresses] of Object.entries(networkInterfaces || {})) {
    const isVirtualName = VIRTUAL_INTERFACE_PATTERN.test(String(name || ""));
    for (const address of addresses || []) {
      const family = String(address?.family || "").toLowerCase();
      if (family && family !== "ipv4" && family !== "ipv6") {
        continue;
      }
      const value = String(address?.address || "").trim();
      if (!value) {
        continue;
      }
      if (isVirtualName || isVirtualTunAddress(value)) {
        ignored.add(value);
      }
    }
  }
  return ignored;
}

export function shouldSkipIceCandidate(candidate, ignoredAddresses = new Set()) {
  const candidateType = extractCandidateType(candidate);
  const candidateAddress = extractCandidateAddress(candidate);
  if (candidateType === "host") {
    return (
      isLoopbackCandidateAddress(candidateAddress)
      || isLinkLocalCandidateAddress(candidateAddress)
      || isVirtualTunAddress(candidateAddress)
      || ignoredAddresses.has(candidateAddress)
    );
  }
  if (candidateType === "srflx") {
    const relatedAddress = extractCandidateRelatedAddress(candidate);
    if (relatedAddress && (isVirtualTunAddress(relatedAddress) || ignoredAddresses.has(relatedAddress))) {
      return true;
    }
  }
  return false;
}

export function buildStorageIceServers(env = {}) {
  const servers = [];
  const rawStun = String(env.STUN_URL || "").trim();
  const stunUrls = rawStun
    .split(",")
    .map((item) => normaliseStunUrl(item))
    .filter(Boolean);
  const dedupedStunUrls = [];
  for (const url of stunUrls) {
    if (!dedupedStunUrls.includes(url)) {
      dedupedStunUrls.push(url);
    }
  }
  if (dedupedStunUrls.length > 0) {
    servers.push({ urls: dedupedStunUrls });
  }
  if (env.TURN_URL && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    servers.push({
      urls: [normaliseTurnUrl(env.TURN_URL)],
      username: env.TURN_USERNAME,
      credential: env.TURN_CREDENTIAL
    });
  }
  if (!servers.length) {
    servers.push({ urls: ["stun:139.155.152.91:3478", "stun:stun.chat.bilibili.com:3478"] });
  }
  return servers;
}

export function partitionDelayedCandidates(delayedCandidates = [], { now = Date.now(), gatheringComplete = false, isConnected = false } = {}) {
  const toSend = [];
  const remaining = [];
  for (const entry of delayedCandidates) {
    const candidateType = entry?.candidateType || extractCandidateType(entry?.candidate);
    if (candidateType === "relay") {
      if (isConnected) {
        continue;
      }
      if (Number(entry?.releaseAt || 0) <= now) {
        toSend.push(entry);
      } else {
        remaining.push(entry);
      }
      continue;
    }
    if (gatheringComplete || Number(entry?.releaseAt || 0) <= now) {
      toSend.push(entry);
    } else {
      remaining.push(entry);
    }
  }
  return { toSend, remaining };
}
