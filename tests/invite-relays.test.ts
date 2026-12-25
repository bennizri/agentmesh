import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { initIdentity, loadConfig } from "../src/identity.js";
import { createInviteLink, parseInviteLink } from "../src/pairing.js";

describe("relays in invite links", () => {
  let root: string;

  const inviteWith = (name: string, relays: string[]) => {
    const homeDir = path.join(root, name);
    initIdentity({ name, relays, homeDir });
    return { homeDir, create: () => createInviteLink({ homeDir }) };
  };

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-invites-"));
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("leaves out a Tailscale relay and still creates a link the peer accepts", () => {
    const created = inviteWith("mixed", [
      "ws://100.64.0.1:7777?token=private-value",
      "wss://nos.lol",
    ]).create();
    assert.deepEqual(parseInviteLink(created.link).relays, ["wss://nos.lol"]);
    assert.equal(created.skippedRelays.length, 1);
    assert.match(created.skippedRelays[0]!, /^ws:\/\/100\.64\.0\.1:7777/);
    assert.doesNotMatch(created.skippedRelays[0]!, /private-value/);
  });

  it("includes at most the 10 relays that a peer accepts", () => {
    const relays = Array.from({ length: 12 }, (_, i) => `wss://relay${i}.example.com`);
    const created = inviteWith("many", relays).create();
    assert.deepEqual(parseInviteLink(created.link).relays, relays.slice(0, 10));
    assert.deepEqual(created.skippedRelays, relays.slice(10));
  });

  it("fails clearly, and saves no invite, when no relay can be used", () => {
    const { homeDir, create } = inviteWith("tailscale-only", ["ws://100.64.0.1:7777"]);
    assert.throws(create, /No configured relay can be used .*wss:\/\//);
    assert.equal(loadConfig(homeDir).invites.length, 0);
  });
});
