import path from "node:path";
import type { Command } from "commander";
import { getDatabasePath, getNodeHome, loadConfig } from "../identity.js";
import { NostrClient } from "../nostr.js";
import { createServiceManager, describeState, installAndReport } from "../service/commands.js";
import { buildWorkerServiceSpec } from "../service/spec.js";
import { MessageStore } from "../storage.js";
import { runClaudeAgent } from "./agent.js";
import { WorkerEngine } from "./engine.js";
import { openRepo, type RepoInfo } from "./git.js";
import { acquireWorkerLock } from "./lock.js";

interface WorkerCliOptions {
  repo: string;
  model?: string;
  maxParallel: string;
  maxPerDay: string;
  catchup?: boolean;
}

const TICK_MS = 3_000;
const RELAY_SYNC_MS = 15_000;

function positiveInteger(value: string, flag: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`${flag} must be a positive whole number.`);
  return Number(value);
}

/** The agent can read the worktree, so the repo must not hold the node's private key. */
async function openSafeRepo(repoPath: string, homeDir: string): Promise<RepoInfo> {
  const repo = await openRepo(path.resolve(repoPath));
  const relative = path.relative(repo.path, path.resolve(homeDir));
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    throw new Error(`${repo.path} contains your AgentMesh home (${homeDir}). Choose another repo.`);
  }
  return repo;
}

/** Runs `task` again only after the previous run ended. */
function repeat(task: () => Promise<unknown>, everyMs: number): void {
  const loop = async (): Promise<void> => {
    await task().catch((err: unknown) => console.error(`[worker:error] ${String(err)}`));
    setTimeout(() => void loop(), everyMs);
  };
  void loop();
}

async function runWorker(options: WorkerCliOptions): Promise<void> {
  const homeDir = getNodeHome();
  const config = loadConfig(homeDir);
  const maxParallel = positiveInteger(options.maxParallel, "--max-parallel");
  const maxPerDay = positiveInteger(options.maxPerDay, "--max-per-day");
  const repo = await openSafeRepo(options.repo, homeDir);
  const releaseLock = acquireWorkerLock(homeDir);
  if (!releaseLock) throw new Error("A worker is already running for this node.");

  const store = new MessageStore(getDatabasePath(homeDir));
  const nostr = new NostrClient({ config, store, homeDir });
  const engine = new WorkerEngine({
    nostr,
    store,
    repo,
    runAgent: runClaudeAgent,
    model: options.model,
    maxParallel,
    maxPerDay,
    sinceTimestamp: options.catchup ? 0 : Date.now(),
    onLog: (line) => console.log(line),
  });
  engine.recover();

  console.log(`AgentMesh worker "${config.name}" is ready.`);
  console.log(`Repo:     ${repo.path} (pull requests into ${repo.base})`);
  console.log(`Limits:   ${maxParallel} at a time, ${maxPerDay} per day`);
  console.log("Security: TRUSTED_SWARM tasks only | sandboxed agent | never merges");
  console.log("Waiting for Swarm tasks... (Press Ctrl+C to stop)\n");

  nostr.subscribe({ onError: (err) => console.error(`[WARN] ${err.message}`) });
  repeat(() => nostr.syncNow(), RELAY_SYNC_MS);
  repeat(() => engine.tick(), TICK_MS);

  const shutdown = (): void => {
    console.log("\nShutting down AgentMesh worker...");
    engine.stop();
    nostr.close();
    store.close();
    releaseLock();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function installWorker(options: WorkerCliOptions): Promise<void> {
  const homeDir = getNodeHome();
  loadConfig(homeDir);
  positiveInteger(options.maxParallel, "--max-parallel");
  positiveInteger(options.maxPerDay, "--max-per-day");
  const repo = await openSafeRepo(options.repo, homeDir);
  const args = ["--repo", repo.path, "--max-parallel", options.maxParallel, "--max-per-day", options.maxPerDay];
  if (options.model) args.push("--model", options.model);
  await installAndReport(createServiceManager(homeDir, "worker"), buildWorkerServiceSpec(homeDir, args));
}

function withRunOptions(command: Command): Command {
  return command
    .option("--repo <path>", "Git repo the tasks are about", ".")
    .option("--model <model>", "Optional Claude model override")
    .option("--max-parallel <n>", "Tasks to work on at the same time", "2")
    .option("--max-per-day <n>", "Tasks to start in 24 hours", "20");
}

export function registerWorkerCommands(program: Command): void {
  const worker = program
    .command("worker")
    .description("Work on Swarm tasks from TRUSTED_SWARM peers automatically and open pull requests");

  withRunOptions(worker.command("run"))
    .description("Run the worker in the foreground")
    .option("--catchup", "Also take open tasks from the last 24 hours", false)
    .action(runWorker);

  withRunOptions(worker.command("install"))
    .description("Install or update the worker as a background service, then start it")
    .action(installWorker);

  worker
    .command("uninstall")
    .description("Stop and remove the background worker")
    .action(async () => {
      const removed = await createServiceManager(getNodeHome(), "worker").uninstall();
      console.log(removed ? "Worker service removed." : "The worker service is not installed.");
    });

  worker
    .command("status")
    .description("Show whether the background worker is running")
    .action(() => {
      const manager = createServiceManager(getNodeHome(), "worker");
      console.log(`Worker: ${describeState(manager.state())}`);
      console.log(`Logs:   ${manager.logHint}`);
    });
}
