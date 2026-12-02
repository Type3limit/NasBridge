import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWebIceServers,
  partitionWebDelayedCandidates
} from "../src/webrtcIceHelpers.js";

test("buildWebIceServers puts TURN-derived STUN and domestic STUN first and preserves TURN", () => {
  const servers = buildWebIceServers({
    VITE_STUN_URL: "stun:stun.l.google.com:19302,stun:stun.chat.bilibili.com:3478",
    VITE_TURN_URL: "turn:139.155.152.91:3478",
    VITE_TURN_USERNAME: "nasuser",
    VITE_TURN_CREDENTIAL: "secret-pass"
  });

  assert.equal(servers.length, 2);
  assert.deepEqual(servers[0].urls, [
    "stun:139.155.152.91:3478",
    "stun:stun.chat.bilibili.com:3478",
    "stun:stun.l.google.com:19302"
  ]);
  assert.deepEqual(servers[1], {
    urls: ["turn:139.155.152.91:3478"],
    username: "nasuser",
    credential: "secret-pass"
  });
});

test("buildWebIceServers omits Google STUN when domestic STUNs are explicitly configured", () => {
  const servers = buildWebIceServers({
    VITE_STUN_URL: "stun:139.155.152.91:3478,stun:stun.chat.bilibili.com:3478",
    VITE_TURN_URL: "turn:139.155.152.91:3478",
    VITE_TURN_USERNAME: "nasuser",
    VITE_TURN_CREDENTIAL: "secret-pass"
  });

  assert.deepEqual(servers[0].urls, [
    "stun:139.155.152.91:3478",
    "stun:stun.chat.bilibili.com:3478"
  ]);
});

test("partitionWebDelayedCandidates never releases relay on gatheringComplete and drops relay once connected", () => {
  const delayed = [
    { candidateType: "relay", candidate: { type: "relay", candidate: "candidate:9 1 udp 16777215 139.155.152.91 49154 typ relay" }, releaseAt: 3500 }
  ];

  const onGatherDone = partitionWebDelayedCandidates(delayed, {
    now: 1320,
    gatheringComplete: true,
    isConnected: false
  });
  assert.equal(onGatherDone.toSend.length, 0);
  assert.equal(onGatherDone.remaining.length, 1);

  const onConnected = partitionWebDelayedCandidates(onGatherDone.remaining, {
    now: 4000,
    gatheringComplete: false,
    isConnected: true
  });
  assert.equal(onConnected.toSend.length, 0);
  assert.equal(onConnected.remaining.length, 0);

  const onExpired = partitionWebDelayedCandidates(onGatherDone.remaining, {
    now: 3600,
    gatheringComplete: false,
    isConnected: false
  });
  assert.equal(onExpired.toSend.length, 1);
  assert.equal(onExpired.remaining.length, 0);
});
