import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { findContactByNpub } from "../identity.js";
import type { NostrClient } from "../nostr.js";
import type { MessageStore, StoredMessage, SwarmTask } from "../storage.js";
import type { CodingAgent } from "./agent.js";
import {
  createWorktree,
  openPullRequest,
  pushChanges,
  removeWorktree,
  worktreesRoot,
  type RepoInfo,
  type TaskWorktree,
} from "./git.js";
import { Journal, taskKey } from "./journal.js";
import { branchName, buildTaskPrompt, pullRequestBody, taskTitle, WORKER_SYSTEM_PROMPT } from "./prompt.js";

const DAY_MS = 24 * 60 * 60_000;
const RETRY_DELAY_MS = 60_000;
const MAX_SUMMARY_CHARS = 4_000;

export interface WorkerOptions {
  nostr: NostrClient;
  store: MessageStore;
  repo: RepoInfo;
  runAgent: CodingAgent;
  model?: string;
  maxParallel: number;
  maxPerDay: number;
  /** Tasks sent before this are left alone. */
  sinceTimestamp: number;
  /** Time for the coordinator to say that another machine claimed first. */
  settleMs?: number;
  openPr?: typeof openPullRequest;
  onLog?: (line: string) => void;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Turns Swarm tasks from TRUSTED_SWARM peers into pull requests:
 * claim, fresh worktree, coding agent, push, PR, DONE. It never merges.
 */
export class WorkerEngine {
  private readonly running = new Map<string, { controller: AbortController; done: Promise<void> }>();
  private readonly retryAfter = new Map<string, number>();
  private readonly journal: Journal;
  private readonly npub: string;

  constructor(private readonly options: WorkerOptions) {
    this.journal = new Journal(options.nostr.homeDir);
    this.npub = options.nostr.refreshConfig().npub;
  }

  /** Call once at startup: a restart kills agents, so their tasks must not stay "in progress". */
  recover(): void {
    for (const entry of this.journal.list()) {
      if (!this.isOurs(entry.threadId)) {
        this.journal.remove(entry.threadId);
      } else if (!entry.result) {
        const where = entry.worktree ? ` Partial work is in ${entry.worktree}.` : "";
        this.journal.save({ ...entry, result: `FAILED: the worker restarted during this task.${where} Send it again to retry.` });
      }
    }
  }

  async tick(): Promise<void> {
    this.stopUnauthorized();
    if (!this.options.nostr.refreshConfig().security.connectionEnabled) return;
    await this.deliverResults();
    for (const task of this.options.store.listTasks({ status: "OPEN", limit: 200 }).reverse()) {
      if (this.running.size >= this.options.maxParallel) return;
      if (!this.shouldRun(task)) continue;
      if (this.startedToday() >= this.options.maxPerDay) {
        this.retryLater(task.threadId);
        this.log(`Daily limit of ${this.options.maxPerDay} tasks reached. "${taskTitle(task.title)}" waits.`);
        return;
      }
      this.start(task);
    }
  }

  /** Waits for current tasks and then delivers their results. */
  async drain(): Promise<void> {
    await Promise.all([...this.running.values()].map((job) => job.done));
    await this.deliverResults();
  }

  stop(): void {
    for (const job of this.running.values()) job.controller.abort();
  }

  private log(line: string): void {
    this.options.onLog?.(`[worker] ${line}`);
  }

  private retryLater(threadId: string): void {
    this.retryAfter.set(threadId, Date.now() + RETRY_DELAY_MS);
  }

  private isWaiting(threadId: string): boolean {
    return (this.retryAfter.get(threadId) ?? 0) > Date.now();
  }

  private isOurs(threadId: string): boolean {
    const task = this.options.store.getTask(threadId);
    return task?.status === "CLAIMED" && task.claimedByNpub === this.npub;
  }

  /** Checked again while running, so blocking a peer or going offline stops its tasks. */
  private isAuthorized(task: SwarmTask): boolean {
    const config = this.options.nostr.refreshConfig();
    const contact = findContactByNpub(task.creatorNpub, config);
    return config.security.connectionEnabled && contact?.trust === "TRUSTED_SWARM" && !contact.blocked;
  }

  private stopUnauthorized(): void {
    for (const [threadId, job] of this.running) {
      const task = this.options.store.getTask(threadId);
      const lost = task?.status === "DONE" || (task?.claimedByNpub ?? this.npub) !== this.npub;
      if (!task || lost || !this.isAuthorized(task)) job.controller.abort();
    }
  }

  private shouldRun(task: SwarmTask): boolean {
    return (
      task.creatorNpub !== this.npub &&
      !this.running.has(task.threadId) &&
      !this.isWaiting(task.threadId) &&
      task.createdAt >= Math.max(this.options.sinceTimestamp, Date.now() - DAY_MS) &&
      this.isAuthorized(task) &&
      this.instructions(task).some((msg) => msg.type === "TASK")
    );
  }

  /** Only the task's creator gives instructions. Other peers on the thread are ignored. */
  private instructions(task: SwarmTask): StoredMessage[] {
    return this.options.store
      .getThreadMessages(task.threadId, 50)
      .filter((msg) => msg.direction === "inbound" && msg.fromNpub === task.creatorNpub)
      .filter((msg) => msg.type !== "CLAIMED" && msg.type !== "DONE");
  }

  private startedToday(): number {
    return this.options.store
      .listTasks({ limit: 1_000 })
      .filter((task) => task.claimedByNpub === this.npub && task.updatedAt > Date.now() - DAY_MS).length;
  }

  private start(task: SwarmTask): void {
    const controller = new AbortController();
    const done = this.runTask(task, controller.signal)
      .catch((err: unknown) => {
        this.retryLater(task.threadId);
        this.log(`"${taskTitle(task.title)}": ${errorText(err)}`);
      })
      .finally(() => this.running.delete(task.threadId));
    this.running.set(task.threadId, { controller, done });
  }

  private async runTask(task: SwarmTask, signal: AbortSignal): Promise<void> {
    const title = taskTitle(task.title);
    if (!(await this.claim(task, title))) return;
    const branch = branchName(title, taskKey(task.threadId).slice(0, 8));
    const worktree = path.join(worktreesRoot(this.options.repo), taskKey(task.threadId));
    this.journal.save({ threadId: task.threadId, worktree });
    this.log(`Started "${title}" on ${branch}`);
    let result: string;
    try {
      result = await this.work(task, title, branch, signal);
    } catch (err) {
      result = `FAILED: ${errorText(err)}\nPartial work, if any, is in ${worktree}.`;
    }
    this.log(`Finished "${title}": ${result.split("\n")[0]}`);
    this.journal.save({ threadId: task.threadId, worktree, result });
  }

  private async claim(task: SwarmTask, title: string): Promise<boolean> {
    this.journal.save({ threadId: task.threadId });
    const claim = await this.options.nostr.claimTask(task.threadId, `Worker started: ${title}`);
    if (claim.claimed) {
      await sleep(this.options.settleMs ?? 5_000);
      if (this.isOurs(task.threadId)) return true;
    }
    this.journal.remove(task.threadId);
    this.retryLater(task.threadId);
    this.log(`Skipped "${title}": ${claim.reason ?? "another machine claimed it first"}`);
    return false;
  }

  private async work(task: SwarmTask, title: string, branch: string, signal: AbortSignal): Promise<string> {
    const { nostr, repo, runAgent, model } = this.options;
    const tree = await createWorktree(repo, branch, taskKey(task.threadId));
    const sender = findContactByNpub(task.creatorNpub, nostr.refreshConfig())?.name ?? task.creatorNpub;
    const summary = await runAgent({
      cwd: tree.path,
      repoGitDir: path.join(repo.path, ".git"),
      cacheDir: path.join(worktreesRoot(repo), ".npm-cache"),
      prompt: buildTaskPrompt(this.instructions(task), sender),
      systemPrompt: WORKER_SYSTEM_PROMPT,
      model,
      signal,
    });
    signal.throwIfAborted();
    const link = await this.publish(task, title, tree, summary);
    await removeWorktree(repo, tree).catch((err: unknown) => this.log(`Could not remove ${tree.path}: ${errorText(err)}`));
    return `${link}\n\n${summary.slice(0, MAX_SUMMARY_CHARS)}`;
  }

  private async publish(task: SwarmTask, title: string, tree: TaskWorktree, summary: string): Promise<string> {
    if (!(await pushChanges(tree, title))) return "No code changes.";
    const openPr = this.options.openPr ?? openPullRequest;
    try {
      return await openPr(this.options.repo, tree.branch, { title, body: pullRequestBody(task.title, summary) });
    } catch (err) {
      return `Pushed branch ${tree.branch}, but opening the pull request failed: ${errorText(err)}`;
    }
  }

  private async deliverResults(): Promise<void> {
    for (const { threadId, result } of this.journal.list()) {
      if (!result || this.isWaiting(threadId)) continue;
      if (!this.isOurs(threadId)) {
        this.journal.remove(threadId);
        continue;
      }
      try {
        await this.sendDone(threadId, result);
        this.journal.remove(threadId);
      } catch (err) {
        this.retryLater(threadId);
        this.log(`Could not send the result, retrying in a minute: ${errorText(err)}`);
      }
    }
  }

  private async sendDone(threadId: string, result: string): Promise<void> {
    try {
      await this.options.nostr.completeTask(threadId, result);
    } catch (err) {
      if (!errorText(err).includes("DLP")) throw err;
      const link = result.split("\n")[0]!;
      const safe = `${link.startsWith("https://") ? link : "Finished"}\n\nThe summary was withheld because it looks like it contains a secret.`;
      await this.options.nostr.completeTask(threadId, safe);
    }
  }
}
