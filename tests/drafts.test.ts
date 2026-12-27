import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { AutopilotEngine } from "../src/autopilot.js";
import { DraftEngine } from "../src/drafts/engine.js";
import { addContact, getDatabasePath, initIdentity, setAutopilotEnabled, setContactBlocked } from "../src/identity.js";
import { NostrClient } from "../src/nostr.js";
import { withInstalledProvider, type ProviderDetection } from "../src/providers.js";
import { startPrivateRelay } from "../src/relay.js";
import { MessageStore, type StoredMessage } from "../src/storage.js";
import { WakeStore } from "../src/wake/store.js";

describe("reply drafts", () => {
  let root: string;
  let home: string;
  let peer: string;
  let relay: Awaited<ReturnType<typeof startPrivateRelay>>;
  let store: MessageStore;
  let nostr: NostrClient;
  let engine: DraftEngine;
  let asked: string[];
  let answer: () => Promise<string>;

  before(async () => {
    relay = await startPrivateRelay({ host: "127.0.0.1", port: 0 });
  });
  after(() => relay.close());

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-drafts-"));
    home = path.join(root, "me");
    initIdentity({ name: "me", tags: [], relays: [relay.url], homeDir: home });
    peer = initIdentity({ name: "peer", tags: [], relays: [relay.url], homeDir: path.join(root, "peer") }).npub;
    addContact({ name: "peer", npub: peer, trust: "COLLEAGUE", homeDir: home });
    store = new MessageStore(getDatabasePath(home));
    nostr = new NostrClient({ store, homeDir: home });
    asked = [];
    answer = async () => "suggested";
    engine = new DraftEngine({
      nostr, store, settleMs: 0, alive: () => true,
      responder: async (ctx) => {
        asked.push(ctx.message.id);
        assert.equal(ctx.allowReadOnlyTools, false);
        return answer();
      },
    });
  });
  afterEach(async () => {
    await engine.close();
    nostr.close();
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  function receive(type: "QUESTION" | "STATUS" = "QUESTION", threadId: string = randomUUID()): string {
    const id = randomUUID();
    store.saveMessage({
      envelope: { id, threadId, type, from: peer, hops: 0, maxHops: 6, payload: "ready?", timestamp: Date.now() },
      nostrEventId: randomUUID(), direction: "inbound", toNpub: "me", status: "accepted",
    });
    return id;
  }
  const outbound = (): StoredMessage[] => store.getConversationMessages(peer).filter((m) => m.direction === "outbound");
  async function draft(): Promise<string> {
    const id = receive();
    engine.poll();
    await engine.drain();
    return id;
  }

  it("suggests a reply and sends nothing until it is approved, then sends the edited text once", async () => {
    const id = await draft();
    assert.deepEqual(engine.open(peer).map((d) => [d.messageId, d.state, d.text]), [[id, "ready", "suggested"]]);
    assert.deepEqual(engine.readyCounts(), { [peer]: 1 });
    assert.equal(outbound().length, 0);
    const results = await Promise.allSettled([engine.send(id, "edited"), engine.send(id, "edited")]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.deepEqual(outbound().map((m) => [m.type, m.payload]), [["ANSWER", "edited"]]);
    assert.deepEqual(engine.open(peer), []);
  });

  it("drafts only new questions, once", async () => {
    receive("STATUS");
    await draft();
    engine.poll();
    await engine.drain();
    assert.equal(asked.length, 1);
  });

  it("leaves the question to an open chat, and to automatic replies", async () => {
    const wake = new WakeStore(getDatabasePath(home));
    wake.register({ chatId: "claude:1", hostPid: 1, watcherPid: 1, hostStartedAt: 0, token: "t", transcriptPath: "", lastActive: Date.now() });
    await draft();
    assert.equal(asked.length, 0);
    wake.remove("claude:1");
    wake.close();
    setAutopilotEnabled(true, home);
    engine.poll();
    assert.equal(asked.length, 0);
    setAutopilotEnabled(false, home);
    engine.poll();
    await engine.drain();
    assert.equal(asked.length, 1);
  });

  it("drops a draft when the question was answered from somewhere else", async () => {
    const id = await draft();
    const question = store.getMessageById(id);
    await nostr.sendMessage({ to: peer, type: "ANSWER", payload: "from a chat", threadId: question?.threadId });
    assert.deepEqual(engine.open(peer), []);
    await assert.rejects(engine.send(id, "again"), /already answered/);
  });

  it("does not send to a contact that was blocked, or text with a secret", async () => {
    const id = await draft();
    await assert.rejects(engine.send(id, `key AKIA${"ABCDEFGH23456789"}`));
    assert.equal(engine.open(peer)[0]?.state, "ready");
    setContactBlocked("peer", true, home);
    await assert.rejects(engine.send(id, "hi"), /disconnected/);
    assert.equal(outbound().length, 0);
  });

  it("shows a failure and lets the user retry or discard", async () => {
    answer = async () => { throw new Error("not signed in"); };
    const id = await draft();
    assert.match(engine.open(peer)[0]?.error ?? "", /not signed in/);
    answer = async () => "second try";
    assert.equal(engine.write(id), true);
    await engine.drain();
    assert.equal(engine.open(peer)[0]?.text, "second try");
    assert.equal(engine.discard(id), true);
    assert.deepEqual(engine.open(peer), []);
  });

  it("does not send a reply that was being written when the user switched to approval", async () => {
    setAutopilotEnabled(true, home);
    const autopilot = new AutopilotEngine({
      nostr, store, followReplyMode: true,
      responder: async () => {
        setAutopilotEnabled(false, home);
        return "too late";
      },
    });
    const id = receive();
    autopilot.pollOnce(0);
    await autopilot.drain();
    assert.equal(outbound().length, 0);
    engine.poll();
    await engine.drain();
    assert.deepEqual(asked, [id]);
  });

  it("also stops replies that were still queued, but not one the user asked for", async () => {
    setAutopilotEnabled(true, home);
    let started = 0;
    const autopilot = new AutopilotEngine({
      nostr, store, followReplyMode: true,
      responder: async () => {
        started += 1;
        setAutopilotEnabled(false, home);
        return "reply";
      },
    });
    receive();
    receive();
    receive();
    autopilot.pollOnce(0);
    await autopilot.drain();
    assert.equal(started, 1);
    assert.equal(outbound().length, 0);
    const wanted = store.getMessageById(receive()) as StoredMessage;
    autopilot.enqueue(wanted, undefined, { skipDbClaim: true, requestedByUser: true });
    await autopilot.drain();
    assert.equal(outbound().length, 1);
  });

  it("frees a question whose automatic reply was abandoned", async () => {
    const id = receive();
    store.claimSingleAutopilotJob(id, { leaseMs: -1 });
    engine.poll();
    assert.equal(asked.length, 0);
    new AutopilotEngine({ nostr, store, followReplyMode: true, responder: async () => "x" }).pollOnce(0);
    engine.poll();
    await engine.drain();
    assert.deepEqual(asked, [id]);
  });

  it("keeps the draft of a second question in the thread, and refuses one for an answered question", async () => {
    const first = receive("QUESTION", "same");
    const second = receive("QUESTION", "same");
    engine.poll();
    await engine.drain();
    engine.poll();
    await engine.drain();
    await engine.send(first, "one");
    assert.deepEqual(engine.open(peer).map((d) => d.messageId), [second]);
    await engine.send(second, "two");
    assert.throws(() => engine.request(second), /already answered/);
    assert.equal(asked.length, 2);
  });

  it("keeps a running autopilot quiet until automatic replies are chosen", async () => {
    let replies = 0;
    const autopilot = new AutopilotEngine({ nostr, store, followReplyMode: true, responder: async () => `auto ${(replies += 1)}` });
    receive();
    assert.equal(autopilot.pollOnce(0), 0);
    setAutopilotEnabled(true, home);
    receive();
    assert.ok(autopilot.pollOnce(0) >= 1);
    await autopilot.drain();
    assert.ok(replies >= 1);
  });
});

describe("AI provider choice", () => {
  const detected = (...installed: string[]): ProviderDetection[] =>
    (["claude", "codex", "gemini", "openai"] as const).map((kind) => ({ kind, label: kind, detail: "", available: installed.includes(kind) }));

  it("uses another installed program only when the chosen one is missing", () => {
    assert.deepEqual(withInstalledProvider({ provider: "claude", model: "opus" }, detected("claude", "codex")), { provider: "claude", model: "opus" });
    assert.deepEqual(withInstalledProvider({ provider: "claude", model: "opus" }, detected("codex")), { provider: "codex", model: undefined });
    assert.deepEqual(withInstalledProvider({ provider: "claude" }, detected("openai")), { provider: "claude" });
    assert.deepEqual(withInstalledProvider({ provider: "openai" }, detected("codex")), { provider: "openai" });
  });
});
