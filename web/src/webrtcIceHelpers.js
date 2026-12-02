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

export function extractStunFromTurnUrl(turnUrl) {
  const normalised = normaliseTurnUrl(turnUrl);
  if (!normalised) {
    return "";
  }
  const stripped = normalised.replace(/^turns?:/, "").split("?")[0].trim();
  if (!stripped) {
    return "";
  }
  return `stun:${stripped}`;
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

export function isLoopbackCandidateAddress(address = "") {
  const value = String(address || "").trim().toLowerCase();
  return value === "127.0.0.1" || value === "::1" || value === "localhost";
}

export function isLinkLocalCandidateAddress(address = "") {
  const value = String(address || "").trim().toLowerCase();
  return value.startsWith("169.254.") || value.startsWith("fe80:");
}

function isGoogleStunUrl(url = "") {
  return /(^|:\/\/|@|\.)stun\.l\.google\.com\b/i.test(String(url || ""));
}

export function buildWebIceServers(env = {}) {
  const servers = [];
  const rawStun = String(env.VITE_STUN_URL || "").trim();
  const turnUrl = env.VITE_TURN_URL;
  const turnUsername = env.VITE_TURN_USERNAME;
  const turnCredential = env.VITE_TURN_CREDENTIAL;

  const configuredStuns = rawStun
    .split(",")
    .map((item) => normaliseStunUrl(item))
    .filter(Boolean);
  const nonGoogleConfigured = configuredStuns.filter((url) => !isGoogleStunUrl(url));
  const googleConfigured = configuredStuns.filter((url) => isGoogleStunUrl(url));
  const turnDerivedStun = extractStunFromTurnUrl(turnUrl);

  const orderedStuns = [];
  const pushUnique = (url) => {
    if (url && !orderedStuns.includes(url)) {
      orderedStuns.push(url);
    }
  };

  pushUnique(turnDerivedStun);
  pushUnique("stun:stun.chat.bilibili.com:3478");
  for (const url of nonGoogleConfigured) {
    pushUnique(url);
  }
  for (const url of googleConfigured) {
    pushUnique(url);
  }

  if (orderedStuns.length > 0) {
    servers.push({ urls: orderedStuns });
  }
  if (turnUrl && turnUsername && turnCredential) {
    servers.push({
      urls: [normaliseTurnUrl(turnUrl)],
      username: turnUsername,
      credential: turnCredential
    });
  }
  if (!servers.length) {
    servers.push({ urls: ["stun:stun.chat.bilibili.com:3478"] });
  }
  return servers;
}

export function partitionWebDelayedCandidates(delayedCandidates = [], { now = Date.now(), gatheringComplete = false, isConnected = false } = {}) {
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
