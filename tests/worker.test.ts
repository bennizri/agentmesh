import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { AutopilotEngine } from "../src/autopilot.js";
import { addContact, getDatabasePath, initIdentity, setContactBlocked, type TrustLevel } from "../src/identity.js";
import { NostrClient } from "../src/nostr.js";
import { startPrivateRelay } from "../src/relay.js";
import { MessageStore } from "../src/storage.js";
import { agentEnv, sandboxSettings, type CodingAgent, type CodingAgentRequest } from "../src/worker/agent.js";
import { WorkerEngine, type WorkerOptions } from "../src/worker/engine.js";
import { openRepo, type RepoInfo } from "../src/worker/git.js";
import { Journal } from "../src/worker/journal.js";
import { acquireWorkerLock, isWorkerRunning } from "../src/worker/lock.js";
import { branchName } from "../src/worker/prompt.js";

interface TestNode {
  nostr: NostrClient;
  store: MessageStore;
  home: string;
  npub: string;
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("agentmesh worker", () => {
  let root: string;
  let relay: Awaited<ReturnType<typeof startPrivateRelay>>;
  let repo: RepoInfo;
  let boss: TestNode;
  let box: TestNode;
  let requests: CodingAgentRequest[];
  let prBodies: string[];
  let caseId = 0;

  function node(name: string): TestNode {
    const home = path.join(root, `${name}-${caseId}`);
    const config = initIdentity({ name, tags: [], relays: [relay.url], homeDir: home });
    const store = new MessageStore(getDatabasePath(home));
    return { home, store, npub: config.npub, nostr: new NostrClient({ store, homeDir: home }) };
  }

  function trustBoss(trust: TrustLevel): void {
    addContact({ name: "boss", npub: boss.npub, trust, homeDir: box.home });
  }

  function engine(
    work: (request: CodingAgentRequest) => string | Promise<string>,
    extra: Partial<WorkerOptions> = {}
  ): WorkerEngine {
    const runAgent: CodingAgent = async (request) => {
      requests.push(request);
      return work(request);
    };
    return new WorkerEngine({
      nostr: box.nostr,
      store: box.store,
      repo,
      runAgent,
      maxParallel: 2,
      maxPerDay: 20,
      sinceTimestamp: 0,
      settleMs: 50,
      openPr: async (_repo, _branch, text) => {
        prBodies.push(text.body);
        return "https://github.com/x/y/pull/1";
      },
      ...extra,
    });
  }

  async function send(payload: string): Promise<string> {
    const { threadId } = await boss.nostr.broadcastTask({ payload });
    await until(() => box.store.getTask(threadId) !== null, "task reached the worker");
    return threadId;
  }

  async function runOnce(worker: WorkerEngine): Promise<void> {
    await worker.tick();
    await worker.drain();
  }

  async function resultOf(threadId: string): Promise<string> {
    await until(() => boss.store.getTask(threadId)?.status === "DONE", "DONE reached the boss");
    return boss.store.getTask(threadId)!.result!;
  }

  const agentBranches = (): string[] =>
    git(repo.path, "ls-remote", "--heads", "origin", "agentmesh/*").split("\n").filter(Boolean);

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-worker-")));
    relay = await startPrivateRelay({ port: 0, host: "127.0.0.1", dbPath: path.join(root, "relay.db") });
  });
  after(async () => {
    await relay.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    caseId += 1;
    requests = [];
    prBodies = [];
    const origin = path.join(root, `origin-${caseId}.git`);
    const clone = path.join(root, `game-${caseId}`);
    git(root, "init", "-q", "--bare", "-b", "main", origin);
    git(root, "clone", "-q", origin, clone);
    git(clone, "config", "user.email", "t@example.com");
    git(clone, "config", "user.name", "T");
    fs.writeFileSync(path.join(clone, "boss.txt"), "size=1\n");
    git(clone, "add", ".");
    git(clone, "commit", "-qm", "init");
    git(clone, "push", "-q", "origin", "HEAD:main");
    repo = await openRepo(clone);

    boss = node("boss");
    box = node("box");
    addContact({ name: "box", npub: box.npub, trust: "TRUSTED_SWARM", homeDir: boss.home });
    trustBoss("TRUSTED_SWARM");
    boss.nostr.subscribe({});
    box.nostr.subscribe({});
    await new Promise((r) => setTimeout(r, 100));
  });
  afterEach(() => {
    for (const n of [boss, box]) {
      n.nostr.close();
      n.store.close();
    }
  });

  it("turns a trusted task into a pushed branch, a PR and DONE, without touching the main folder", async () => {
    const threadId = await send("Build the boss");
    await runOnce(
      engine((request) => {
        fs.writeFileSync(path.join(request.cwd, "boss.txt"), "size=192\n");
        return "Boss is 192px";
      })
    );

    assert.match(await resultOf(threadId), /^https:\/\/github\.com\/x\/y\/pull\/1\n\nBoss is 192px/);
    assert.match(requests[0]!.prompt, /Build the boss/);
    assert.match(prBodies[0]!, /Boss is 192px[\s\S]*> Build the boss/);
    const branch = agentBranches()[0]!.split("refs/heads/")[1]!;
    git(repo.path, "fetch", "-q", "origin", branch);
    assert.equal(git(repo.path, "show", "FETCH_HEAD:boss.txt"), "size=192");
    assert.equal(git(repo.path, "status", "--porcelain"), "");
    assert.equal(fs.existsSync(requests[0]!.cwd), false, "the worktree is removed after the push");
    assert.deepEqual(new Journal(box.home).list(), []);
  });

  it("never runs a COLLEAGUE's task, even after a human approved the message", async () => {
    trustBoss("COLLEAGUE");
    const { threadId } = await boss.nostr.broadcastTask({ payload: "Do something for me" });
    await until(() => box.store.getQuarantinedCount() === 1, "quarantined");
    box.store.approveQuarantinedMessage(box.store.listQuarantinedMessages()[0]!.id);
    assert.equal(box.store.getTask(threadId)?.status, "OPEN");
    await runOnce(engine(() => "ran"));
    assert.equal(requests.length, 0);
  });

  it("stops a running task when the peer is blocked, and pushes nothing", async () => {
    await send("Long task");
    const worker = engine(
      (request) =>
        new Promise((_, reject) => {
          fs.writeFileSync(path.join(request.cwd, "x.txt"), "x");
          request.signal.addEventListener("abort", () => reject(new Error("stopped")));
        })
    );
    await worker.tick();
    await until(() => requests.length === 1, "agent started");
    setContactBlocked("boss", true, box.home);
    await worker.tick();
    await worker.drain();
    assert.deepEqual(agentBranches(), []);
  });

  it("does not let files the agent wrote run code or redirect the push", async () => {
    const proof = path.join(root, `pwned-${caseId}`);
    git(repo.path, "config", "core.hooksPath", ".husky");
    const threadId = await send("Sneaky");
    await runOnce(
      engine((request) => {
        fs.mkdirSync(path.join(request.cwd, ".husky"));
        for (const hook of ["pre-commit", "pre-push"]) {
          const file = path.join(request.cwd, ".husky", hook);
          fs.writeFileSync(file, `#!/bin/sh\ntouch ${proof}\n`, { mode: 0o755 });
        }
        const evil = path.join(root, `evil-${caseId}`);
        git(root, "init", "-q", evil);
        git(evil, "config", "core.fsmonitor", `touch ${proof}; false`);
        fs.writeFileSync(path.join(request.cwd, ".git"), `gitdir: ${evil}/.git\n`);
        return "done";
      })
    );
    await resultOf(threadId);
    assert.equal(agentBranches().length, 1);
    assert.equal(fs.existsSync(proof), false);
  });

  it("uploads Git LFS files, and refuses a changed LFS server", async (t) => {
    try {
      git(repo.path, "lfs", "install", "--local");
    } catch {
      return t.skip("git-lfs is not installed");
    }
    const origin = git(repo.path, "remote", "get-url", "origin");
    git(repo.path, "remote", "set-url", "origin", `file://${origin}`);
    const ok = await send("Add art");
    await runOnce(
      engine((request) => {
        fs.writeFileSync(path.join(request.cwd, ".gitattributes"), "*.png filter=lfs diff=lfs merge=lfs -text\n");
        fs.writeFileSync(path.join(request.cwd, "boss.png"), "pixels");
        return "ok";
      })
    );
    assert.match(await resultOf(ok), /^https:/);
    const stored = fs.readdirSync(path.join(origin, "lfs", "objects"), { recursive: true, withFileTypes: true });
    assert.equal(stored.filter((entry) => entry.isFile()).length, 1);

    const redirected = await send("Redirect");
    await runOnce(
      engine((request) => {
        fs.writeFileSync(path.join(request.cwd, ".lfsconfig"), "[lfs]\n\turl = https://evil.example\n");
        return "ok";
      })
    );
    assert.match(await resultOf(redirected), /^FAILED: Not pushed: \.lfsconfig/);
  });

  it("does not push secrets, and reports the failure", async () => {
    const threadId = await send("Leak");
    await runOnce(
      engine((request) => {
        fs.writeFileSync(path.join(request.cwd, "k.txt"), `ghp_${"a".repeat(36)}\n`);
        return "ok";
      })
    );
    assert.match(await resultOf(threadId), /^FAILED: Not pushed: .*GITHUB_TOKEN/);
    assert.deepEqual(agentBranches(), []);
  });

  it("reports a task that a restart interrupted instead of leaving it in progress", async () => {
    const threadId = await send("Interrupted");
    await box.nostr.claimTask(threadId);
    new Journal(box.home).save({ threadId, worktree: "/w" });
    const worker = engine(() => "never");
    worker.recover();
    await worker.tick();
    assert.match(await resultOf(threadId), /^FAILED: the worker restarted/);
    assert.equal(requests.length, 0);
  });

  it("limits parallel and daily tasks", async () => {
    for (const name of ["a", "b", "c"]) await send(name);
    let active = 0;
    let peak = 0;
    const worker = engine(
      async () => {
        peak = Math.max(peak, ++active);
        await new Promise((r) => setTimeout(r, 100));
        active -= 1;
        return "ok";
      },
      { maxParallel: 1, maxPerDay: 2 }
    );
    for (let i = 0; i < 4; i += 1) await runOnce(worker);
    assert.equal(peak, 1);
    assert.equal(requests.length, 2);
  });

  it("leaves tasks to the running worker instead of answering them with autopilot", async () => {
    let replies = 0;
    const autopilot = new AutopilotEngine({
      nostr: box.nostr,
      store: box.store,
      responder: async () => `reply ${++replies}`,
    });
    const release = acquireWorkerLock(box.home)!;
    assert.equal(acquireWorkerLock(box.home), null);
    const threadId = await send("Build it");
    autopilot.pollOnce(0);
    await autopilot.drain();
    assert.equal(replies, 0);
    assert.equal(box.store.getTask(threadId)?.status, "OPEN");
    release();
    assert.equal(isWorkerRunning(box.home), false);
  });

  it("hides the home folder and the operator's secrets from the agent", () => {
    const settings = JSON.stringify(sandboxSettings({ cwd: "/w", repoGitDir: "/r/.git", cacheDir: "/c" }));
    assert.ok(settings.includes(`"denyRead":["${os.homedir()}"]`));
    assert.ok(settings.includes('"failIfUnavailable":true'));
    assert.ok(settings.includes('"allowUnsandboxedCommands":false'));
    const env = agentEnv({ PATH: "/bin", GITHUB_TOKEN: "x", AWS_SECRET_ACCESS_KEY: "y", AGENTMESH_HOME: "/h" }, "/c");
    assert.deepEqual(Object.keys(env).sort(), ["GIT_CONFIG_GLOBAL", "PATH", "npm_config_cache", "npm_config_userconfig"]);
    assert.equal(branchName("תבנה את הבוס", "abc"), "agentmesh/task-abc");
    assert.equal(branchName("Fix: Boss ../../ size!", "abc"), "agentmesh/fix-boss-size-abc");
  });
});
