import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStorageIceServers,
  collectIgnoredCandidateAddresses,
  partitionDelayedCandidates,
  shouldSkipIceCandidate
} from "../src/p2pIceHelpers.js";

test("collectIgnoredCandidateAddresses ignores Meta/Clash/Wintun/198.18 while preserving Ethernet and easytier", () => {
  const ignored = collectIgnoredCandidateAddresses({
    Meta: [{ family: "IPv4", address: "172.19.0.1" }],
    clash: [{ family: "IPv4", address: "198.18.0.1" }],
    wintun0: [{ family: "IPv4", address: "10.0.0.2" }],
    easytier: [{ family: "IPv4", address: "10.144.144.1" }],
    "以太网 3": [{ family: "IPv4", address: "192.168.31.52" }],
    tun0: [{ family: "IPv4", address: "172.20.0.1" }],
    eth0: [{ family: "IPv4", address: "198.18.1.5" }]
  });

  assert.equal(ignored.has("172.19.0.1"), true);
  assert.equal(ignored.has("198.18.0.1"), true);
  assert.equal(ignored.has("10.0.0.2"), true);
  assert.equal(ignored.has("172.20.0.1"), true);
  assert.equal(ignored.has("198.18.1.5"), true);
  assert.equal(ignored.has("10.144.144.1"), false);
  assert.equal(ignored.has("192.168.31.52"), false);
});

test("shouldSkipIceCandidate drops host AND srflx tied to virtual TUN but keeps physical NIC srflx", () => {
  const ignored = new Set(["172.19.0.1"]);

  assert.equal(
    shouldSkipIceCandidate({
      type: "host",
      address: "172.19.0.1",
      candidate: "candidate:1 1 udp 2122260224 172.19.0.1 62806 typ host"
    }, ignored),
    true
  );

  assert.equal(
    shouldSkipIceCandidate({
      type: "srflx",
      address: "182.148.118.214",
      candidate: "candidate:2 1 udp 1686052607 182.148.118.214 14283 typ srflx raddr 172.19.0.1 rport 64713"
    }, ignored),
    true
  );

  assert.equal(
    shouldSkipIceCandidate({
      type: "srflx",
      address: "182.148.118.214",
      candidate: "candidate:3 1 udp 1685921535 182.148.118.214 14281 typ srflx raddr 192.168.31.52 rport 64715"
    }, ignored),
    false
  );

  assert.equal(
    shouldSkipIceCandidate({
      type: "host",
      address: "10.144.144.1",
      candidate: "candidate:4 1 udp 2122194688 10.144.144.1 62807 typ host"
    }, ignored),
    false
  );
});

test("buildStorageIceServers parses comma-separated STUNs and defaults to domestic STUNs", () => {
  const configured = buildStorageIceServers({
    STUN_URL: "stun:139.155.152.91:3478, stun:stun.chat.bilibili.com:3478, stun:139.155.152.91:3478"
  });
  assert.deepEqual(configured, [
    { urls: ["stun:139.155.152.91:3478", "stun:stun.chat.bilibili.com:3478"] }
  ]);

  const fallback = buildStorageIceServers({});
  assert.deepEqual(fallback, [
    { urls: ["stun:139.155.152.91:3478", "stun:stun.chat.bilibili.com:3478"] }
  ]);
});

test("partitionDelayedCandidates never force-flushes relay on gatheringComplete and drops relay once connected", () => {
  const delayed = [
    { candidateType: "srflx", candidate: { type: "srflx" }, releaseAt: 1300 },
    { candidateType: "relay", candidate: { type: "relay" }, releaseAt: 3500 }
  ];

  // Gathering finished early at 1100ms: flush srflx, KEEP holding relay!
  const onGatherDone = partitionDelayedCandidates(delayed, {
    now: 1100,
    gatheringComplete: true,
    isConnected: false
  });
  assert.equal(onGatherDone.toSend.length, 1);
  assert.equal(onGatherDone.toSend[0].candidateType, "srflx");
  assert.equal(onGatherDone.remaining.length, 1);
  assert.equal(onGatherDone.remaining[0].candidateType, "relay");

  // Direct P2P succeeded before relay delay elapsed: drop queued relay!
  const onConnected = partitionDelayedCandidates(onGatherDone.remaining, {
    now: 3600,
    gatheringComplete: false,
    isConnected: true
  });
  assert.equal(onConnected.toSend.length, 0);
  assert.equal(onConnected.remaining.length, 0);

  // Direct P2P still hasn't connected when delay expires: release relay!
  const onTimeout = partitionDelayedCandidates(onGatherDone.remaining, {
    now: 3600,
    gatheringComplete: false,
    isConnected: false
  });
  assert.equal(onTimeout.toSend.length, 1);
  assert.equal(onTimeout.toSend[0].candidateType, "relay");
  assert.equal(onTimeout.remaining.length, 0);
});
