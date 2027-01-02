import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Event } from "nostr-tools/pure";
import { AutopilotEngine } from "../src/autopilot.js";
import { DraftEngine } from "../src/drafts/engine.js";
import { addContact, getDatabasePath, initIdentity, setAutopilotEnabled } from "../src/identity.js";
import { NostrClient } from "../src/nostr.js";
import { startPrivateRelay } from "../src/relay.js";
import { MessageStore } from "../src/storage.js";
import { startUiServer } from "../src/ui-server.js";

interface Node {
  name: string;
  home: string;
  npub: string;
  store: MessageStore;
  nostr: NostrClient;
}

describe("hop limit with human approval", () => {
  let root: string;
  let relay: Awaited<ReturnType<typeof startPrivateRelay>>;
  let a: Node;
  let b: Node;

  before(async () => {
    relay = await startPrivateRelay({ host: "127.0.0.1", port: 0 });
  });
  after(() => relay.close());

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-hops-"));
    const [nodeA, nodeB] = ["a", "b"].map((name) => {
      const home = path.join(root, name);
      const { npub } = initIdentity({ name, tags: [], relays: [relay.url], homeDir: home });
      const store = new MessageStore(getDatabasePath(home));
      return { name, home, npub, store, nostr: new NostrClient({ store, homeDir: home }) };
    });
    a = nodeA!;
    b = nodeB!;
    addContact({ name: "b", npub: b.npub, trust: "TRUSTED_SWARM", homeDir: a.home });
    addContact({ name: "a", npub: a.npub, trust: "TRUSTED_SWARM", homeDir: b.home });
  });
  afterEach(() => {
    mock.timers.reset();
    for (const node of [a, b]) {
      node.nostr.close();
      node.store.close();
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Signs and records a message on the sender, as after publishing. */
  function post(from: Node, to: Node, threadId: string, approved = false): { event: Event; hops: number } {
    const { event, envelope } = from.nostr.prepareSignedMessage({
      to: to.npub, type: "QUESTION", payload: "x", threadId, hopsOverride: approved ? 0 : undefined,
    });
    from.store.saveMessage({ envelope, nostrEventId: event.id, direction: "outbound", toNpub: to.npub });
    return { event, hops: envelope.hops };
  }
  function exchange(from: Node, to: Node, threadId: string, approved = false): number {
    const { event, hops } = post(from, to, threadId, approved);
    to.nostr.handleIncomingEvent(event);
    return hops;
  }
  /** Both sides reply automatically until the limit stops one of them. */
  function runAutomatic(threadId: string, first: Node = a): number[] {
    const hops: number[] = [];
    let [from, to] = first === a ? [a, b] : [b, a];
    try {
      while (hops.length < 20) {
        hops.push(exchange(from, to, threadId));
        [from, to] = [to, from];
      }
    } catch (err) {
      assert.match(String(err), /Hop limit exceeded/);
    }
    return hops;
  }

  it("stops an automatic conversation at the limit", () => {
    assert.deepEqual(runAutomatic("t"), [0, 1, 2, 3, 4, 5, 6]);
  });

  it("lets a supervised conversation go on in both directions, and stops again when nobody approves", () => {
    for (let i = 0; i < 12; i++) {
      assert.equal(exchange(a, b, "t", true), 0);
      assert.equal(exchange(b, a, "t", true), 0);
    }
    assert.equal(b.store.getThreadMessages("t", 100).length, 24);
    assert.deepEqual(runAutomatic("t"), [1, 2, 3, 4, 5, 6]);
  });

  it("goes on after the limit when only one side is supervised", () => {
    runAutomatic("t");
    for (let i = 0; i < 10; i++) {
      assert.equal(exchange(a, b, "t", true), 0);
      assert.equal(exchange(b, a, "t"), 1);
    }
  });

  it("ignores an old message that arrives late, and counts the same in any order", () => {
    const old = post(a, b, "t", true).event;
    const events = [1, 2, 3].map(() => post(a, b, "t").event);
    for (const event of events) b.nostr.handleIncomingEvent(event);
    b.nostr.handleIncomingEvent(old);
    b.nostr.handleIncomingEvent(old);
    assert.equal(b.store.getThreadState("t")?.lastHops, 3);

    // Relays send stored messages newest first.
    const reset = post(a, b, "t", true).event;
    const next = post(a, b, "t").event;
    b.nostr.handleIncomingEvent(next);
    b.nostr.handleIncomingEvent(reset);
    assert.equal(b.store.getThreadState("t")?.lastHops, 1);
    assert.equal(a.store.getThreadState("t")?.lastHops, 1);
  });

  for (const [label, ahead] of [["sender", 0], ["receiver", 1]] as const) {
    it(`works when the clock of the ${label} is ahead`, () => {
      const start = Date.now();
      mock.timers.enable({ apis: ["Date"], now: start });
      const at = (from: Node, to: Node, approved = false): number => {
        mock.timers.setTime(start + (from === [a, b][ahead] ? 300_000 : 0));
        return exchange(from, to, "t", approved);
      };
      for (let hops = 0; hops <= 6; hops++) assert.equal(hops % 2 ? at(b, a) : at(a, b), hops);
      assert.equal(at(a, b, true), 0);
      for (let hops = 1; hops <= 6; hops++) assert.equal(hops % 2 ? at(b, a) : at(a, b), hops);
      assert.throws(() => at(b, a), /Hop limit exceeded/);
    });
  }

  it("keeps the lowest maxHops, and counts swarm updates", async () => {
    const { envelope, event } = a.nostr.prepareSignedMessage({ to: b.npub, type: "TASK", payload: "x", threadId: "t", maxHops: 2 });
    a.store.saveMessage({ envelope, nostrEventId: event.id, direction: "outbound", toNpub: b.npub });
    b.nostr.handleIncomingEvent(event);
    assert.equal(exchange(b, a, "t", true), 0);
    assert.equal((await b.nostr.claimTask("t")).claimed, true);
    assert.equal(b.store.getThreadState("t")?.lastHops, 1);
    await b.nostr.completeTask("t", "done");
    assert.equal(b.store.getThreadState("t")?.lastHops, 2);
    assert.equal(b.store.getThreadState("t")?.maxHops, 2);
    assert.throws(() => exchange(b, a, "t"), /Hop limit exceeded/);
  });

  it("writes and sends a draft for a message at the limit, but no automatic reply", async () => {
    runAutomatic("t");
    const last = b.store.readMessages({ threadId: "t", markAsRead: false }).at(-1)!;
    assert.equal(last.hops, last.maxHops);
    const autopilot = new AutopilotEngine({ nostr: b.nostr, store: b.store, responder: async () => "no" });
    assert.equal(autopilot.shouldHandle(last), false);

    const drafts = new DraftEngine({
      nostr: b.nostr, store: b.store, settleMs: 0, alive: () => false, responder: async () => "[FOLLOWUP] And then?",
    });
    // The first use ignores questions that were there before.
    const id = randomUUID();
    b.store.saveMessage({
      envelope: { id, threadId: "t", type: "QUESTION", from: a.npub, hops: 6, maxHops: 6, payload: "x", timestamp: Date.now() + 100 },
      nostrEventId: randomUUID(), direction: "inbound", toNpub: b.npub,
    });
    try {
      drafts.poll();
      await drafts.drain();
      const [draft] = drafts.open(a.npub);
      assert.deepEqual([draft?.messageId, draft?.replyType, draft?.text], [id, "QUESTION", "And then?"]);
      await drafts.send(id, "And then?");
      assert.equal(b.store.getThreadState("t")?.lastHops, 0);
    } finally {
      await drafts.close();
    }
  });

  it("starts the count again for a message typed in the app", async () => {
    runAutomatic("t");
    const ui = await startUiServer({ homeDir: b.home, port: 0, openBrowser: false, notifications: false });
    try {
      const res = await fetch(`${ui.url}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-AgentMesh-Token": ui.apiToken },
        body: JSON.stringify({ to: "a", type: "ANSWER", payload: "go on", threadId: "t" }),
      });
      const sent = (await res.json()) as { envelope?: { hops: number } };
      assert.equal(sent.envelope?.hops, 0);
    } finally {
      await ui.close();
    }
  });

  it("honours userApproved over MCP only while automatic replies are off", async () => {
    runAutomatic("t");
    const mcp = new Client({ name: "test", version: "1.0.0" });
    await mcp.connect(new StdioClientTransport({
      command: "node",
      args: [path.resolve("dist/cli.js"), "mcp"],
      env: { ...process.env, AGENTMESH_HOME: b.home } as Record<string, string>,
    }));
    const send = async (userApproved?: boolean): Promise<string> => {
      const res = await mcp.callTool({
        name: "send_message",
        arguments: { to: "a", type: "ANSWER", payload: "x", threadId: "t", userApproved },
      });
      return (res.content as Array<{ text: string }>)[0]!.text;
    };
    try {
      assert.match(await send(), /Hop limit exceeded/);
      setAutopilotEnabled(true, b.home);
      assert.match(await send(true), /Hop limit exceeded/);
      setAutopilotEnabled(false, b.home);
      assert.equal(JSON.parse(await send(true)).hops, 0);
      assert.equal(JSON.parse(await send()).hops, 1);
    } finally {
      await mcp.close();
    }
  });
});
