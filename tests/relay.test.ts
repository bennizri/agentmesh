import assert from "node:assert/strict";
import fs from "node:fs";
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
import { MessageStore } from "../src/storage.js";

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
    let clientA = new NostrClient({ store: storeA, homeDir: homeA });
    let clientB = new NostrClient({ store: storeB, homeDir: homeB });

    try {
      // Health & NIP-11 checks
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

      // Live delivery through our private relay
      clientB.subscribe({});
      await new Promise((r) => setTimeout(r, 100));

      const broadcast = await clientA.broadcastTask({ payload: "Run private relay benchmark" });
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(storeB.getTask(broadcast.threadId)?.status, "OPEN");

      // Send a second message while B is offline, then restart the relay on the same port/dbPath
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

      // B reconnects & syncs missed message from SQLite-backed private relay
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

  it("enforces private npub allowlist, kind restriction, 64KB size cap, and optional WS token", async () => {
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
    });

    try {
      // 1. Missing token -> 401 upgrade rejection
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

      // 2. Valid token -> connects cleanly
      const ws = new WebSocket(`${relay.url}?token=top-secret-swarm`);
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });

      const sendAndAwaitOk = (event: unknown): Promise<[string, string, boolean, string]> =>
        new Promise((resolve) => {
          ws.once("message", (raw) => resolve(JSON.parse(raw.toString("utf-8"))));
          ws.send(JSON.stringify(["EVENT", event]));
        });

      try {
        // Stranger pubkey rejected by allowlist
        const strangerEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "hello",
          },
          keysStranger.secretKey
        );
        const resStranger = await sendAndAwaitOk(strangerEvent);
        assert.equal(resStranger[2], false);
        assert.match(resStranger[3], /allowlist/i);

        // Disallowed Nostr kind (kind 1 public note) rejected
        const wrongKindEvent = finalizeEvent(
          {
            kind: 1,
            created_at: Math.floor(Date.now() / 1000),
            tags: [],
            content: "public note",
          },
          keysAllowed.secretKey
        );
        const resWrongKind = await sendAndAwaitOk(wrongKindEvent);
        assert.equal(resWrongKind[2], false);
        assert.match(resWrongKind[3], /kind 1/i);

        // Oversized (>64KB) event rejected
        const oversizedEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "X".repeat(70_000),
          },
          keysAllowed.secretKey
        );
        const resOversized = await sendAndAwaitOk(oversizedEvent);
        assert.equal(resOversized[2], false);
        assert.match(resOversized[3], /limit/i);

        // Allowed pubkey + valid AgentMesh kind succeeds!
        const okEvent = finalizeEvent(
          {
            kind: AGENT_MESSAGE_KIND,
            created_at: Math.floor(Date.now() / 1000),
            tags: [["p", keysAllowed.pubkeyHex]],
            content: "valid encrypted payload",
          },
          keysAllowed.secretKey
        );
        const resOk = await sendAndAwaitOk(okEvent);
        assert.equal(resOk[2], true);
      } finally {
        ws.close();
      }
    } finally {
      await relay.close();
    }
  });
});
