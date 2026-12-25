import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { scanForSecrets } from "../security.js";

const execFileAsync = promisify(execFile);

export interface RepoInfo {
  path: string;
  /** Default branch on origin, for example "main". */
  base: string;
}

export interface TaskWorktree {
  path: string;
  branch: string;
  gitDir: string;
  baseCommit: string;
}

export interface PullRequestText {
  title: string;
  body: string;
}

async function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(command, args, {
      cwd,
      timeout: 5 * 60_000,
      maxBuffer: 256 * 1024 * 1024,
      env: { ...env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout.trim();
  } catch (err) {
    // The default message repeats every argument, including the whole PR text.
    const { stderr, message } = err as Error & { stderr?: string };
    throw new Error(`${command} ${args[0]} failed: ${stderr?.trim() || message}`.slice(0, 600));
  }
}

export async function openRepo(repoPath: string): Promise<RepoInfo> {
  const root = await run("git", ["rev-parse", "--show-toplevel"], repoPath);
  await run("git", ["remote", "get-url", "origin"], root);
  await run("git", ["remote", "set-head", "origin", "--auto"], root);
  const head = await run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], root);
  return { path: root, base: head.replace(/^origin\//, "") };
}

/** Folder that holds the worktrees, next to the repo. */
export function worktreesRoot(repo: RepoInfo): string {
  return `${repo.path}-worker`;
}

export async function createWorktree(
  repo: RepoInfo,
  branch: string,
  dirName: string
): Promise<TaskWorktree> {
  const target = path.join(worktreesRoot(repo), dirName);
  fs.mkdirSync(worktreesRoot(repo), { recursive: true });
  await run("git", ["fetch", "origin", repo.base], repo.path);
  await run(
    "git",
    ["worktree", "add", "--no-track", "-b", branch, target, `origin/${repo.base}`],
    repo.path
  );
  return {
    path: target,
    branch,
    gitDir: await run("git", ["rev-parse", "--absolute-git-dir"], target),
    baseCommit: await run("git", ["rev-parse", "HEAD"], target),
  };
}

/**
 * Runs outside the agent's sandbox, so nothing the agent wrote may choose what git executes:
 * the git folder is the one recorded before the agent ran (it could edit the ".git" file),
 * and hooks are off (they can live inside the worktree, as with husky).
 */
function worktreeGit(tree: TaskWorktree, args: string[]): Promise<string> {
  return run("git", ["-c", "core.hooksPath=/dev/null", ...args], tree.path, {
    ...process.env,
    GIT_DIR: tree.gitDir,
    GIT_WORK_TREE: tree.path,
  });
}

function assertNoSecrets(diff: string): void {
  const added = diff
    .split("\n")
    .filter((line) => line.startsWith("+"))
    .join("\n");
  // The generic "password = ..." rule matches ordinary code, so only real key formats block a push.
  const rules = scanForSecrets(added)
    .findings.map((finding) => finding.rule)
    .filter((rule) => rule !== "GENERIC_SECRET_ASSIGNMENT");
  if (rules.length > 0) throw new Error(`Not pushed: the changes contain secrets [${rules.join(", ")}].`);
}

/** Hooks are off, and Git LFS uploads files from a hook, so that step is done here. */
async function pushLfsFiles(tree: TaskWorktree): Promise<void> {
  const files = await worktreeGit(tree, ["lfs", "ls-files", "--name-only"]).catch(() => "");
  if (files) await worktreeGit(tree, ["lfs", "push", "origin", "HEAD"]);
}

/** Commits and pushes the agent's work. Returns false when it changed nothing. */
export async function pushChanges(tree: TaskWorktree, message: string): Promise<boolean> {
  await worktreeGit(tree, ["add", "--all"]);
  const diff = await worktreeGit(tree, ["diff", "--cached", "--no-ext-diff", "--no-textconv", tree.baseCommit]);
  if (!diff) return false;
  assertNoSecrets(diff);
  if (await worktreeGit(tree, ["diff", "--cached", "--name-only", tree.baseCommit, "--", ".lfsconfig"])) {
    throw new Error("Not pushed: .lfsconfig was changed, which can send files to another server.");
  }
  await worktreeGit(tree, ["commit", "--no-gpg-sign", "-m", message]);
  await pushLfsFiles(tree);
  await worktreeGit(tree, ["push", "origin", `HEAD:refs/heads/${tree.branch}`]);
  return true;
}

export function openPullRequest(
  repo: RepoInfo,
  branch: string,
  text: PullRequestText
): Promise<string> {
  return run(
    "gh",
    ["pr", "create", "--head", branch, "--base", repo.base, "--title", text.title, "--body", text.body],
    repo.path
  );
}

export async function removeWorktree(repo: RepoInfo, tree: TaskWorktree): Promise<void> {
  await run("git", ["worktree", "remove", "--force", tree.path], repo.path);
}
