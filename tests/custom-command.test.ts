import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { AutopilotResponderContext } from "../src/autopilot.js";
import { createCustomCommandResponder } from "../src/providers.js";

/** Bigger than the pipe buffer, so writing it always fails if the command never reads it. */
const LARGE_PROMPT = "x".repeat(1024 * 1024);

describe("custom command responder", () => {
  let root: string;

  const context = {
    message: { fromNpub: "npub1test", threadId: "t1", type: "QUESTION" },
    systemPrompt: "SYSTEM",
    userPrompt: LARGE_PROMPT,
    allowReadOnlyTools: false,
  } as AutopilotResponderContext;

  function responderFor(name: string, script: string) {
    const customCommand = path.join(root, name);
    fs.writeFileSync(customCommand, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return createCustomCommandResponder({ customCommand, timeoutMs: 10_000 });
  }

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-custom-"));
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns the reply of a command that never reads the prompt", async () => {
    assert.equal(await responderFor("no-read.sh", "echo done")(context), "done");
  });

  it("reports the command's own error when it exits before reading the prompt", async () => {
    const respond = responderFor("fails.sh", "echo 'no API key' >&2\nexit 3");
    await assert.rejects(respond(context), /exited with code 3: no API key/);
  });

  it("still passes the whole prompt to a command that reads it", async () => {
    const reply = await responderFor("reads.sh", "wc -c | tr -d ' '")(context);
    assert.equal(reply, String(LARGE_PROMPT.length));
  });
});
