import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { AutopilotResponderContext } from "../src/autopilot.js";
import {
  createProviderResponder,
  describeProviderAccess,
  supportsReadOnlyTools,
} from "../src/providers.js";

/** Records how it was called, and hangs unless stdin is closed, like the real Codex. */
const FAKE_CLI = `#!/bin/sh
cat > /dev/null
printf '%s\\n' "$@" > "$RECORD_DIR/args"
pwd > "$RECORD_DIR/cwd"
ls -A > "$RECORD_DIR/files"
cat deny-all.toml > "$RECORD_DIR/policy" 2>/dev/null
echo "fake reply"
`;

describe("AI provider isolation", () => {
  const savedEnv = { ...process.env };
  let root: string;

  const context = {
    systemPrompt: "SYSTEM",
    userPrompt: "QUESTION",
    allowReadOnlyTools: true, // Codex and Gemini must stay locked even if this is set.
  } as AutopilotResponderContext;

  const recorded = (name: string): string => fs.readFileSync(path.join(root, name), "utf8").trim();

  function hasPair(args: string[], flag: string, value: string): boolean {
    return args.some((arg, i) => arg === flag && args[i + 1] === value);
  }

  before(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-providers-")));
    const cli = path.join(root, "cli");
    fs.writeFileSync(cli, FAKE_CLI, { mode: 0o755 });
    process.env.RECORD_DIR = root;
    process.env.AGENTMESH_CODEX_BIN = cli;
    process.env.AGENTMESH_GEMINI_BIN = cli;
  });
  after(() => {
    process.env = savedEnv;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("runs Codex without tools, user config or a shared folder", async () => {
    const reply = await createProviderResponder({ provider: "codex", model: "m1" }, 5_000)(context);
    assert.equal(reply, "fake reply");
    const args = recorded("args").split("\n");
    for (const feature of ["shell_tool", "unified_exec", "code_mode_host", "apps", "plugins", "view_image"]) {
      assert.ok(hasPair(args, "--disable", feature), `${feature} must be disabled`);
    }
    assert.ok(hasPair(args, "--sandbox", "read-only"));
    assert.ok(hasPair(args, "-m", "m1"));
    assert.ok(args.includes("--ignore-user-config"));
    assert.ok(args.includes("--no-subagents"));
    assert.equal(recorded("files"), "");
    assert.notEqual(recorded("cwd"), process.cwd());
    assert.equal(fs.existsSync(recorded("cwd")), false);
  });

  it("runs Gemini with a deny-all policy and no extensions or MCP servers", async () => {
    const reply = await createProviderResponder({ provider: "gemini" }, 5_000)(context);
    assert.equal(reply, "fake reply");
    const args = recorded("args").split("\n");
    const policy = args[args.indexOf("--admin-policy") + 1] ?? "";
    assert.equal(path.basename(policy), "deny-all.toml");
    assert.ok(hasPair(args, "--policy", policy));
    assert.ok(hasPair(args, "--extensions", "none"));
    assert.ok(hasPair(args, "--allowed-mcp-server-names", "agentmesh-none"));
    assert.match(recorded("policy"), /toolName = "\*"\ndecision = "deny"/);
    assert.equal(fs.existsSync(recorded("cwd")), false);
  });

  it("describes access honestly for each provider", () => {
    assert.equal(supportsReadOnlyTools("claude"), true);
    assert.equal(supportsReadOnlyTools("codex"), false);
    assert.equal(supportsReadOnlyTools("gemini"), false);
    assert.match(describeProviderAccess("custom"), /NOT restricted/);
    assert.match(describeProviderAccess("codex"), /no file, command or web access/);
  });
});
