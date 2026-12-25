import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { addContact, getDatabasePath, initIdentity } from "../src/identity.js";
import { NostrClient } from "../src/nostr.js";
import { startPrivateRelay, type AgentMeshRelayHandle } from "../src/relay.js";
import { MessageStore } from "../src/storage.js";

const run = promisify(execFile);

describe("approving from the command line", () => {
  let root: string;
  let relay: AgentMeshRelayHandle;
  const cleanups: Array<() => void> = [];

  const node = (name: string) => {
    const homeDir = path.join(root, name);
    const { npub } = initIdentity({ name, relays: [relay.url], homeDir });
    const store = new MessageStore(getDatabasePath(homeDir));
    const client = new NostrClient({ store, homeDir });
    cleanups.push(() => {
      client.close();
      store.close();
    });
    return { name, npub, homeDir, store, client };
  };

  const approve = (homeDir: string, id: string) =>
    run(process.execPath, ["--import", "tsx", "src/cli.ts", "approve", id], {
      env: { ...process.env, AGENTMESH_HOME: homeDir },
    });

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-approve-"));
    relay = await startPrivateRelay({ port: 0 });
  });

  after(async () => {
    cleanups.forEach((cleanup) => cleanup());
    await relay.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("passes CLAIMED and DONE on to a participant that only knows the task creator", async () => {
    const hub = node("hub");
    const worker = node("worker");
    const other = node("other");
    for (const peer of [worker, other]) {
      // The hub has to approve what these peers send. They trust the hub.
      addContact({ name: peer.name, npub: peer.npub, trust: "COLLEAGUE", homeDir: hub.homeDir });
      addContact({ name: "hub", npub: hub.npub, trust: "TRUSTED_SWARM", homeDir: peer.homeDir });
    }

    const { threadId } = await hub.client.broadcastTask({ payload: "Fix it", includeColleagues: true });
    await worker.client.syncNow({ maxWaitMs: 1_000 });
    await other.client.syncNow({ maxWaitMs: 1_000 });

    const approveNext = async (): Promise<string> => {
      await hub.client.syncNow({ maxWaitMs: 1_000 });
      const pending = hub.store.listQuarantinedMessages();
      assert.equal(pending.length, 1);
      const { stdout } = await approve(hub.homeDir, pending[0]!.id.slice(0, 8));
      await other.client.syncNow({ maxWaitMs: 1_000 });
      return stdout;
    };

    assert.equal((await worker.client.claimTask(threadId)).claimed, true);
    assert.match(await approveNext(), /Updated 1 other participant/);
    assert.equal(other.store.getTask(threadId)?.status, "CLAIMED");
    assert.equal(other.store.getTask(threadId)?.claimedByNpub, worker.npub);

    await worker.client.completeTask(threadId, "All done");
    assert.match(await approveNext(), /Updated 1 other participant/);
    assert.equal(other.store.getTask(threadId)?.status, "DONE");
    assert.match(other.store.getTask(threadId)?.result ?? "", /All done/);
  });
});
