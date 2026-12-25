import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { finalizeEvent, generateSecretKey, type Event } from "nostr-tools/pure";
import WebSocket from "ws";
import { AGENT_MESSAGE_KIND } from "../src/nostr.js";
import { startPrivateRelay, type AgentMeshRelayHandle } from "../src/relay.js";

/** All test connections come from 127.0.0.1, exactly like machines behind one reverse proxy. */
async function withRelay(
  limits: { maxEventsPerMinute?: number; maxReqsPerMinute?: number },
  use: (relay: AgentMeshRelayHandle) => Promise<void>
): Promise<void> {
  const relay = await startPrivateRelay({ port: 0, ...limits });
  try {
    await use(relay);
  } finally {
    await relay.close();
  }
}

/** Sends frames on a new connection and returns one reply per frame. */
function talk(url: string, frames: unknown[]): Promise<unknown[][]> {
  return new Promise((resolve, reject) => {
    const replies: unknown[][] = [];
    const ws = new WebSocket(url);
    ws.on("error", reject);
    ws.on("open", () => frames.forEach((f) => ws.send(JSON.stringify(f))));
    ws.on("message", (raw) => {
      replies.push(JSON.parse(raw.toString("utf-8")) as unknown[]);
      if (replies.length === frames.length) {
        ws.close();
        resolve(replies);
      }
    });
  });
}

function sender() {
  const key = generateSecretKey();
  let n = 0;
  return (): Event =>
    finalizeEvent(
      {
        kind: AGENT_MESSAGE_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: `message ${n++}`,
      },
      key
    );
}

const publish = async (url: string, events: Event[]): Promise<boolean[]> =>
  (await talk(url, events.map((e) => ["EVENT", e]))).map((r) => r[2] as boolean);

describe("private relay rate limits behind one IP", () => {
  it("limits each sender key without blocking the others", async () => {
    await withRelay({ maxEventsPerMinute: 3 }, async ({ url }) => {
      const busy = sender();
      const other = sender();
      assert.deepEqual(await publish(url, [busy(), busy(), busy(), busy()]), [true, true, true, false]);
      // A new connection does not reset the limit of the busy sender.
      assert.deepEqual(await publish(url, [busy()]), [false]);
      assert.deepEqual(await publish(url, [other()]), [true]);
    });
  });

  it("does not let others use up a sender's limit with forged or repeated events", async () => {
    await withRelay({ maxEventsPerMinute: 2 }, async ({ url }) => {
      const victim = sender();
      const first = victim();
      const { id, pubkey, kind, tags, created_at } = victim();
      const forged = { id, pubkey, kind, tags, created_at, content: "forged", sig: first.sig };
      assert.deepEqual(await publish(url, [first, first, first]), [true, true, true]);
      assert.deepEqual(await publish(url, [forged, forged, forged]), [false, false, false]);
      assert.deepEqual(await publish(url, [victim()]), [true]);
    });
  });

  it("still caps one IP that uses many sender keys", async () => {
    await withRelay({ maxEventsPerMinute: 1 }, async ({ url }) => {
      const results = await publish(url, Array.from({ length: 12 }, () => sender()()));
      assert.equal(results.filter(Boolean).length, 10);
    });
  });

  it("limits REQ per connection, and per IP across connections", async () => {
    await withRelay({ maxReqsPerMinute: 2 }, async ({ url }) => {
      const reqs = (n: number) => Array.from({ length: n }, () => ["REQ", "s", { kinds: [1] }]);
      const verbs = async (n: number) => (await talk(url, reqs(n))).map((r) => r[0]);
      assert.deepEqual(await verbs(3), ["EOSE", "EOSE", "NOTICE"]);
      assert.deepEqual(await verbs(2), ["EOSE", "EOSE"]);
      for (let i = 0; i < 7; i++) await verbs(2);
      assert.deepEqual(await verbs(2), ["EOSE", "NOTICE"]);
    });
  });
});
