import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { finalizeEvent } from "nostr-tools/pure";
import WebSocket from "ws";
import {
  addContact,
  getDatabasePath,
  getKeypair,
  initIdentity,
} from "../src/identity.js";
import { AGENT_MESSAGE_KIND, NostrClient } from "../src/nostr.js";
import { startPrivateRelay } from "../src/relay.js";
import { maskRelayUrl, stripRelayCredentials } from "../src/relay-validate.js";
import { MessageStore } from "../src/storage.js";

function sendRawHttp(port: number, rawRequest: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, "127.0.0.1", () => {
      sock.write(rawRequest);
    });
    const chunks: Buffer[] = [];
    sock.on("data", (c) => chunks.push(c));
    sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    sock.on("error", reject);
  });
}

describe("AgentMesh Private Relay", () => {
  let tmpRoot: string;

  before(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-relay-test-"));
  });

  after(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("routes NIP-44 encrypted messages & Swarm tasks, persists to SQLite across restarts, and serves /health + NIP-11", async () => {
    const dbPath = path.join(tmpRoot, "relay.db");
    let relay = await startPrivateRelay({ port: 0, dbPath });

    const homeA = path.join(tmpRoot, "node-a");
    const homeB = path.join(tmpRoot, "node-b");

    const cfgA = initIdentity({ name: "mgr-a", relays: [relay.url], homeDir: homeA });
    const cfgB = initIdentity({ name: "mgr-b", relays: [relay.url], homeDir: homeB });
    addContact({ name: "mgr-b", npub: cfgB.npub, trust: "TRUSTED_SWARM", homeDir: homeA });
    addContact({ name: "mgr-a", npub: cfgA.npub, trust: "TRUSTED_SWARM", homeDir: homeB });

    const storeA = new MessageStore(getDatabasePath(homeA));
    const storeB = new MessageStore(getDatabasePath(homeB));
    const clientA = new NostrClient({ store: storeA, homeDir: homeA });
    let clientB = new NostrClient({ store: storeB, homeDir: homeB });

    try {
      const healthRes = await fetch(`${relay.httpUrl}/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; storedEvents: number };
      assert.equal(health.ok, true);
      assert.equal(health.storedEvents, 0);

      const nip11Res = await fetch(relay.httpUrl, {
        headers: { Accept: "application/nostr+json" },
      });
      assert.equal(nip11Res.status, 200);
      const nip11 = (await nip11Res.json()) as { name: string; supported_nips: number[] };
      assert.match(nip11.name, /AgentMesh/);
      assert.ok(nip11.supported_nips.includes(44));

      clientB.subscribe({});
      await new Promise((r) => setTimeout(r, 100));

      const broadcast = await clientA.broadcastTask({ payload: "Run private relay benchmark" });
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(storeB.getTask(broadcast.threadId)?.status, "OPEN");

      clientB.close();
      await clientA.sendMessage({
        to: "mgr-b",
        type: "QUESTION",
        payload: "Catch-up after relay restart!",
      });
      const savedPort = relay.port;
      await relay.close();

      relay = await startPrivateRelay({ port: savedPort, dbPath });
      assert.ok(relay.getStats().storedEvents >= 2);

      clientB = new NostrClient({ store: storeB, homeDir: homeB });
      const synced = await clientB.syncNow({ maxWaitMs: 1_500, sinceSeconds: 0 });
      assert.ok(synced.accepted >= 1);
      const unread = storeB.readMessages({ unreadOnly: true });
      assert.ok(unread.some((m) => m.payload === "Catch-up after relay restart!"));
    } finally {
      clientA.close();
      clientB.close();
      storeA.close();
      storeB.close();
      await relay.close();
    }
  });

  it("never crashes on malformed HTTP (GET //, bad Host) or invalid REQ filters, and enforces allowlist/token/future/limits", async () => {
    const homeAllowed = path.join(tmpRoot, "allow-ok");
    const homeStranger = path.join(tmpRoot, "allow-stranger");
    const cfgAllowed = initIdentity({ name: "allowed", relays: ["ws://127.0.0.1:1"], homeDir: homeAllowed });
    const cfgStranger = initIdentity({ name: "stranger", relays: ["ws://127.0.0.1:1"], homeDir: homeStranger });
    const keysAllowed = getKeypair(cfgAllowed);
    const keysStranger = getKeypair(cfgStranger);

    const relay = await startPrivateRelay({
      port: 0,
      allowedPubkeys: [cfgAllowed.npub],
      authToken: "top-secret-swarm",
      maxSubsPerClient: 2,
      maxEventsPerMinute: 10,
      retentionDays: 1,
    });

    try {
      // 1. Malformed HTTP requests (even WITHOUT token) return 400 and never crash the relay
      const badPathResp = await sendRawHttp(relay.port, "GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      assert.match(badPathResp, /400 Bad Request/);

      const badHostResp = await sendRawHttp(relay.port, "GET /health HTTP/1.1\r\nHost: [invalid::host\r\nConnection: close\r\n\r\n");
      assert.match(badHostResp, /200 OK/);

      const badUpgradeResp = await sendRawHttp(
        relay.port,
        "GET // HTTP/1.1\r\nHost: bad:host:name\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
      );
      assert.match(badUpgradeResp, /400 Bad Request/);

      // 2. Missing token -> 401 upgrade rejection
      await assert.rejects(
        () =>
          new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(relay.url);
            ws.once("open", () => {
              ws.close();
              resolve();
            });
            ws.once("error", reject);
          }),
        /401/
      );

      // 3. Valid token -> connects cleanly
      const ws = new WebSocket(`${relay.url}?token=top-secret-swarm`);
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });

      const sendAndAwait = (frame: unknown): Promise<unknown[]> =>
        new Promise((resolve) => {
          ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf-8"))));
          ws.send(JSON.stringify(frame));
        });

      try {
        // Invalid REQ filters return NOTICE and never crash
        for (const badFilter of [
          { authors: [123] },
          { ids: [{}] },
          { limit: 1.5 },
          { kinds: ["nope"] },
          "not-an-object",
        ]) {
          const resp = await sendAndAwait(["REQ", "bad-sub", badFilter]);
          assert.equal(resp[0], "NOTICE");
        }

        // Far-future event (+10 years) rejected
        const futureEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000) + 10 * 365 * 86_400,
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "from the year 2036",
          },
          keysAllowed.secretKey
        );
        const resFuture = await sendAndAwait(["EVENT", futureEvent]);
        assert.equal(resFuture[2], false);
        assert.match(String(resFuture[3]), /future/i);

        // Stranger pubkey rejected by publish allowlist
        const strangerEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "hello",
          },
          keysStranger.secretKey
        );
        const resStranger = await sendAndAwait(["EVENT", strangerEvent]);
        assert.equal(resStranger[2], false);
        assert.match(String(resStranger[3]), /allowlist/i);

        // Disallowed kind rejected
        const wrongKindEvent = finalizeEvent(
          {
            kind: 1,
            created_at: Math.floor(Date.now() / 1000),
            tags: [],
            content: "public note",
          },
          keysAllowed.secretKey
        );
        const resWrongKind = await sendAndAwait(["EVENT", wrongKindEvent]);
        assert.equal(resWrongKind[2], false);
        assert.match(String(resWrongKind[3]), /kind 1/i);

        // Oversized (>64KB) rejected
        const oversizedEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "X".repeat(70_000),
          },
          keysAllowed.secretKey
        );
        const resOversized = await sendAndAwait(["EVENT", oversizedEvent]);
        assert.equal(resOversized[2], false);
        assert.match(String(resOversized[3]), /limit/i);

        // Valid event succeeds and is pruned by stored_at when retention passes
        const okEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "valid encrypted payload",
          },
          keysAllowed.secretKey
        );
        const resOk = await sendAndAwait(["EVENT", okEvent]);
        assert.equal(resOk[2], true);
        assert.equal(relay.getStats().storedEvents, 1);

        // Advance prune clock by 2 days (> 1d retention) -> pruned by stored_at
        const pruned = relay.pruneNow(Date.now() + 2 * 86_400_000);
        assert.equal(pruned, 1);
        assert.equal(relay.getStats().storedEvents, 0);

        // Subscription cap enforced (maxSubsPerClient=2)
        assert.equal((await sendAndAwait(["REQ", "s1", { kinds: [AGENT_MESSAGE_KIND] }]))[0], "EOSE");
        assert.equal((await sendAndAwait(["REQ", "s2", { kinds: [AGENT_MESSAGE_KIND] }]))[0], "EOSE");
        const thirdSub = await sendAndAwait(["REQ", "s3", { kinds: [AGENT_MESSAGE_KIND] }]);
        assert.equal(thirdSub[0], "NOTICE");
        assert.match(String(thirdSub[1]), /max 2 subscriptions/i);
      } finally {
        ws.close();
      }

      // Token masking & credential stripping helpers
      assert.equal(
        maskRelayUrl("wss://relay.example.com?token=mysecret&foo=1"),
        "wss://relay.example.com/?token=***&foo=1"
      );
      assert.equal(
        stripRelayCredentials("wss://relay.example.com?token=mysecret&foo=1"),
        "wss://relay.example.com/?foo=1"
      );
      assert.equal(
        maskRelayUrl("wss://nos.lol"),
        "wss://nos.lol"
      );
    } finally {
      await relay.close();
    }
  });

  it("delivers waiting #p messages to an offline node even after 2,500 newer messages to other peers", async () => {
    const dbPath = path.join(tmpRoot, "relay-scale.db");
    const homeSender = path.join(tmpRoot, "scale-sender");
    const homeOffline = path.join(tmpRoot, "scale-offline");
    const homeOther = path.join(tmpRoot, "scale-other");

    const cfgSender = initIdentity({ name: "sender", relays: ["ws://127.0.0.1:1"], homeDir: homeSender });
    const cfgOffline = initIdentity({ name: "offline", relays: ["ws://127.0.0.1:1"], homeDir: homeOffline });
    const cfgOther = initIdentity({ name: "other", relays: ["ws://127.0.0.1:1"], homeDir: homeOther });

    const keysSender = getKeypair(cfgSender);
    const keysOffline = getKeypair(cfgOffline);
    const keysOther = getKeypair(cfgOther);

    // Seed DB directly via RelayStore with 1 message for offline + 2,500 newer messages for other
    const { RelayStore } = await import("../src/relay-store.js");
    const seedStore = new RelayStore({
      dbPath,
      retentionDays: 30,
      maxStoredEvents: 10_000,
      maxQueryLimit: 500,
    });
    const baseSec = Math.floor(Date.now() / 1000) - 3_000;
    const waitingEvent = finalizeEvent(
      {
        kind: AGENT_MESSAGE_KIND,
        created_at: baseSec,
        tags: [["p", keysOffline.pubkeyHex]],
        content: "waiting-for-offline-node",
      },
      keysSender.secretKey
    );
    seedStore.saveEvent(waitingEvent);

    for (let i = 1; i <= 2_500; i++) {
      const filler = finalizeEvent(
        {
          kind: AGENT_MESSAGE_KIND,
          created_at: baseSec + i,
          tags: [["p", keysOther.pubkeyHex]],
          content: `other-msg-${i}`,
        },
        keysSender.secretKey
      );
      seedStore.saveEvent(filler);
    }
    seedStore.close();

    const relay = await startPrivateRelay({ port: 0, dbPath });
    try {
      const ws = new WebSocket(relay.url);
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });

      const receivedIds: string[] = [];
      await new Promise<void>((resolve) => {
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString("utf-8")) as unknown[];
          if (msg[0] === "EVENT") {
            receivedIds.push((msg[2] as { id: string }).id);
          } else if (msg[0] === "EOSE") {
            resolve();
          }
        });
        ws.send(
          JSON.stringify([
            "REQ",
            "offline-catchup",
            { kinds: [AGENT_MESSAGE_KIND], "#p": [keysOffline.pubkeyHex] },
          ])
        );
      });
      ws.close();

      assert.deepEqual(receivedIds, [waitingEvent.id]);
    } finally {
      await relay.close();
    }
  });

  it("reports token-gated private relay as connected in NostrClient.getRelayStatus() without watchdog loops", async () => {
    const relay = await startPrivateRelay({ port: 0, authToken: "watchdog-token" });
    const tokenUrl = `${relay.url}?token=watchdog-token`;
    const home = path.join(tmpRoot, "watchdog-token-node");
    initIdentity({ name: "tok-node", relays: [tokenUrl], homeDir: home });
    const store = new MessageStore(getDatabasePath(home));
    const client = new NostrClient({ store, homeDir: home });

    try {
      client.subscribe({});
      await new Promise((r) => setTimeout(r, 200));
      const statuses = client.getRelayStatus();
      assert.equal(statuses.length, 1);
      assert.equal(statuses[0]?.connected, true);
    } finally {
      client.close();
      store.close();
      await relay.close();
    }
  });
});
