import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { isRecentEnoughToAnswer, MAX_QUESTION_AGE_MS } from "../src/autopilot.js";
import { LaunchdManager, renderLaunchdPlist } from "../src/service/launchd.js";
import {
  buildServiceSpec,
  buildWorkerServiceSpec,
  resolveClaudePath,
  resolveNodePath,
  serviceName,
} from "../src/service/spec.js";
import { renderSystemdUnit, SystemdManager } from "../src/service/systemd.js";
import type { CommandResult, ManagerDeps, ServiceSpec } from "../src/service/types.js";

const OK: CommandResult = { code: 0, stdout: "", stderr: "" };

describe("agentmesh service", () => {
  const savedEnv = { ...process.env };
  let root: string;
  let calls: string[];

  function makeExecutable(...parts: string[]): string {
    const file = path.join(root, ...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
    return file;
  }

  function deps(respond: (line: string) => CommandResult | undefined = () => undefined): ManagerDeps {
    return {
      run: (command, args) => {
        const line = [command, ...args].join(" ");
        calls.push(line);
        return respond(line) ?? OK;
      },
      sleep: async () => {},
      userHome: root,
      uid: 501,
    };
  }

  function spec(overrides: Partial<ServiceSpec> = {}): ServiceSpec {
    return {
      name: "agentmesh",
      description: "AgentMesh autopilot",
      nodePath: "/usr/bin/node",
      cliPath: "/opt/agentmesh/dist/cli.js",
      cliArgs: ["autopilot", "--catchup"],
      workingDirectory: "/home/ben",
      environment: { AGENTMESH_HOME: "/home/ben/.agentmesh" },
      logPath: path.join(root, "autopilot.log"),
      ...overrides,
    };
  }

  before(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-service-")));
  });
  beforeEach(() => {
    calls = [];
    delete process.env.XDG_CONFIG_HOME;
    process.env.AGENTMESH_CLAUDE_BIN = makeExecutable("bin", "claude");
  });
  after(() => {
    process.env = savedEnv;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("escapes special characters for systemd and rejects line breaks", () => {
    const unit = renderSystemdUnit(
      spec({ cliPath: '/a b/%h/$HOME/"q"\\cli.js', environment: { X: "50% $Y" } })
    );
    assert.ok(unit.includes('"/a b/%%h/$$HOME/\\"q\\"\\\\cli.js"'));
    assert.ok(unit.includes('Environment="X=50%% $Y"'));
    assert.ok(unit.includes("Restart=always"));
    assert.throws(() => renderSystemdUnit(spec({ cliArgs: ["a\nExecStartPre=/bin/evil"] })), /Control/);
  });

  it("gives the worker its own service, so it never replaces autopilot", () => {
    const home = path.join(root, "node");
    const worker = buildWorkerServiceSpec(home, ["--repo", "/game"], "/x/cli.js");
    assert.deepEqual(worker.cliArgs, ["worker", "run", "--catchup", "--repo", "/game"]);
    assert.notEqual(worker.name, buildServiceSpec(home, {}, "/x/cli.js").name);
    assert.equal(worker.logPath, path.join(home, "worker.log"));
    assert.equal(serviceName("/home/ben/.agentmesh", "linux", "/home/ben", "worker"), "agentmesh-worker");
  });

  it("escapes XML for launchd and keeps the job alive", () => {
    const plist = renderLaunchdPlist(spec({ cliPath: "/a&b/<cli>.js" }));
    assert.ok(plist.includes("<string>/a&amp;b/&lt;cli&gt;.js</string>"));
    assert.match(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
    assert.match(plist, /<key>ThrottleInterval<\/key>\s*<integer>5<\/integer>/);
    assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  });

  it("installs, updates and removes a systemd service", async () => {
    const manager = new SystemdManager("agentmesh", deps((line) => {
      if (line.includes(" show agentmesh.service")) return { ...OK, stdout: "ActiveState=active\nMainPID=42\n" };
      if (line.startsWith("loginctl")) return { ...OK, stdout: "Linger=no\n" };
      return undefined;
    }));
    const first = await manager.install(spec());
    assert.deepEqual(first.state, { installed: true, running: true, pid: 42 });
    assert.match(first.warnings.join(), /enable-linger/);
    await manager.install(spec({ cliArgs: ["autopilot"] }));
    assert.ok(!fs.readFileSync(manager.definitionPath, "utf8").includes("--catchup"));
    assert.equal(calls.filter((c) => c === "systemctl --user restart agentmesh.service").length, 2);

    assert.equal(await manager.uninstall(), true);
    assert.equal(fs.existsSync(manager.definitionPath), false);
    assert.equal(await manager.uninstall(), false);
  });

  it("writes nothing when there is no systemd user manager", async () => {
    const manager = new SystemdManager("no-bus", deps(() => ({ code: 1, stdout: "", stderr: "Failed to connect to bus" })));
    await assert.rejects(manager.install(spec()), /Failed to connect to bus/);
    assert.equal(fs.existsSync(manager.definitionPath), false);
  });

  it("never overwrites or deletes a definition it did not create", async () => {
    const manager = new SystemdManager("foreign", deps());
    fs.mkdirSync(path.dirname(manager.definitionPath), { recursive: true });
    fs.writeFileSync(manager.definitionPath, "[Service]\n");
    await assert.rejects(manager.install(spec()), /not created by agentmesh/);
    await assert.rejects(manager.uninstall(), /not created by agentmesh/);
    assert.equal(fs.readFileSync(manager.definitionPath, "utf8"), "[Service]\n");
  });

  it("retries launchd bootstrap while the old job is still stopping", async () => {
    let failures = 2;
    const manager = new LaunchdManager("com.agentmesh.autopilot", path.join(root, "autopilot.log"), deps((line) => {
      if (line.startsWith("launchctl bootstrap") && failures-- > 0) return { code: 5, stdout: "", stderr: "Input/output error" };
      if (line.startsWith("launchctl print")) return { ...OK, stdout: "\tstate = running\n\tpid = 77\n" };
      return undefined;
    }));
    const result = await manager.install(spec());
    assert.deepEqual(result.state, { installed: true, running: true, pid: 77 });
    assert.equal(calls.filter((c) => c.startsWith("launchctl bootstrap gui/501 ")).length, 3);
    assert.equal(fs.statSync(path.join(root, "autopilot.log")).mode & 0o777, 0o600);
    assert.equal(await manager.uninstall(), true);
    assert.equal(await manager.uninstall(), false);
  });

  it("keeps the launchd definition when the job cannot be stopped", async () => {
    let stuck = false;
    const manager = new LaunchdManager("com.agentmesh.stuck", path.join(root, "stuck.log"), deps((line) =>
      stuck && line.startsWith("launchctl bootout") ? { code: 1, stdout: "", stderr: "busy" } : undefined
    ));
    await manager.install(spec());
    stuck = true;
    await assert.rejects(manager.uninstall(), /could not stop/);
    assert.equal(fs.existsSync(manager.definitionPath), true);
  });

  it("prefers a stable Node path over a versioned one", () => {
    const versioned = makeExecutable("Cellar", "node", "22.1.0", "bin", "node");
    const stable = path.join(root, "bin", "node");
    fs.symlinkSync(versioned, stable);
    assert.equal(resolveNodePath(versioned, [stable]), stable);
    assert.equal(resolveNodePath(versioned, [path.join(root, "missing")]), versioned);
  });

  it("finds Claude on PATH and fails clearly when it is missing", () => {
    assert.equal(resolveClaudePath("claude", path.join(root, "bin")), path.join(root, "bin", "claude"));
    assert.throws(() => resolveClaudePath("claude", path.join(root, "empty")), /AGENTMESH_CLAUDE_BIN/);
  });

  it("answers questions up to 24 hours old", () => {
    const now = 1_800_000_000_000;
    assert.equal(isRecentEnoughToAnswer({ timestamp: now - MAX_QUESTION_AGE_MS }, now), true);
    assert.equal(isRecentEnoughToAnswer({ timestamp: now - MAX_QUESTION_AGE_MS - 1 }, now), false);
  });

  it("gives each node home its own service name", () => {
    assert.equal(serviceName("/home/ben/.agentmesh", "linux", "/home/ben"), "agentmesh");
    assert.equal(serviceName("/Users/ben/.agentmesh", "darwin", "/Users/ben"), "com.agentmesh.autopilot");
    assert.match(serviceName("/tmp/other", "linux", "/home/ben"), /^agentmesh-[0-9a-f]{8}$/);
  });

  it("builds the autopilot command and protects the private key folder", () => {
    const home = path.join(root, "project", "node-home");
    const project = path.join(root, "other-project");
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(project);
    const built = buildServiceSpec(home, { model: "sonnet", catchup: false }, "/x/cli.js");
    assert.deepEqual(built.cliArgs, ["autopilot", "--model", "sonnet"]);
    assert.equal(built.environment.AGENTMESH_HOME, home);
    assert.deepEqual(buildServiceSpec(home, {}, "/x/cli.js").cliArgs, ["autopilot", "--catchup"]);

    const cwd = process.cwd();
    try {
      for (const unsafe of [home, path.dirname(home)]) {
        process.chdir(unsafe);
        assert.throws(() => buildServiceSpec(home, { swarmReadonly: true }, "/x/cli.js"), /private key/);
      }
      process.chdir(project);
      assert.equal(buildServiceSpec(home, { swarmReadonly: true }, "/x/cli.js").workingDirectory, project);
    } finally {
      process.chdir(cwd);
    }
  });
});
