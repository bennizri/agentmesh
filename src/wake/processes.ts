import { execFileSync } from "node:child_process";

interface ProcessInfo {
  parentPid: number;
  command: string;
}

export type ProcessLookup = (pid: number) => ProcessInfo | null;

/** Chats that stay open and wait for the user. Unknown programs are left alone. */
const CHAT_ENTRYPOINTS = new Set(["cli", "t3-code", "claude-vscode", "claude-desktop"]);

export const MAX_ANCESTORS = 30;

/** The clock can be corrected after a program started, so start times are compared loosely. */
const START_TOLERANCE_MS = 2 * 60_000;
const START_CHECK_MS = 60_000;
const startTimes = new Map<number, { startedAt: number; checkedAt: number }>();

/** When the program started, or 0 when it is not known. */
export function processStartedAt(pid: number): number {
  if (process.platform === "win32") return 0;
  try {
    const text = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return Date.parse(`${text} UTC`) || 0;
  } catch {
    return 0;
  }
}

/** With `startedAt`, a new program that got the same pid does not count. Other users' programs never do. */
export function isAlive(pid: number, startedAt: number = 0): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (!startedAt) return true;
  let known = startTimes.get(pid);
  if (!known || Date.now() - known.checkedAt > START_CHECK_MS) {
    known = { startedAt: processStartedAt(pid), checkedAt: Date.now() };
    startTimes.set(pid, known);
  }
  return !known.startedAt || Math.abs(known.startedAt - startedAt) < START_TOLERANCE_MS;
}

export const lookupWithPs: ProcessLookup = (pid) => {
  if (process.platform === "win32") return null;
  try {
    const line = execFileSync("ps", ["-ww", "-o", "ppid=", "-o", "args=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const match = /^(\d+)\s+(.*)$/s.exec(line);
    return match ? { parentPid: Number(match[1]), command: match[2] ?? "" } : null;
  } catch {
    return null;
  }
};

function isClaude(command: string): boolean {
  const [program = "", script = ""] = command.split(/\s+/);
  const name = /(^|[\\/])(node|bun)(\.exe)?$/.test(program) ? script : program;
  return /(^|[\\/])claude(\.exe)?$/.test(name) || /claude-code[\\/]cli\.js$/.test(name);
}

function isOneShot(command: string): boolean {
  return /\s(-p|--print)(\s|$)/.test(command) && !/--input-format[ =]stream-json/.test(command);
}

/**
 * Claude Code waits for background hooks before a one-shot run ends, so watching from
 * `claude -p` would hang it. A run started from inside another chat inherits that chat's
 * entrypoint, so its parents are checked too.
 */
export function isOpenChat(
  claudePid: number,
  entrypoint: string | undefined,
  lookup: ProcessLookup = lookupWithPs
): boolean {
  if (!entrypoint || !CHAT_ENTRYPOINTS.has(entrypoint)) return false;
  const claude = lookup(claudePid);
  if (!claude) return process.platform === "win32";
  if (isOneShot(claude.command)) return false;

  let pid = claude.parentPid;
  for (let i = 0; i < MAX_ANCESTORS && pid > 1; i += 1) {
    const parent = lookup(pid);
    if (!parent) break;
    if (isClaude(parent.command)) return false;
    pid = parent.parentPid;
  }
  return true;
}

const CODEX_OPTIONS_WITH_VALUE = new Set([
  "-c", "--config", "-m", "--model", "-p", "--profile", "-C", "--cd", "-s", "--sandbox", "-a", "--ask-for-approval",
  "-i", "--image", "--enable", "--disable", "--remote", "--remote-auth-token-env", "--add-dir", "--local-provider",
]);

/** Only the first word that is not an option can be a subcommand. Later ones belong to the prompt. */
function codexSubcommand(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (CODEX_OPTIONS_WITH_VALUE.has(arg)) i += 1;
    else if (!arg.startsWith("-")) return arg;
  }
  return undefined;
}

/**
 * The Codex process that runs the chat, 0 when it cannot be known (Windows), or null for
 * one-shot runs such as `codex exec`, which nobody can talk to.
 */
export function findCodexHost(startPid: number, lookup: ProcessLookup = lookupWithPs): number | null {
  let pid = startPid;
  for (let i = 0; i < MAX_ANCESTORS && pid > 1; i += 1) {
    const info = lookup(pid);
    if (!info) break;
    const [program = "", ...args] = info.command.split(/\s+/);
    if (/(^|[\\/])codex(\.exe)?$/.test(program)) {
      return ["exec", "e"].includes(codexSubcommand(args) ?? "") ? null : pid;
    }
    pid = info.parentPid;
  }
  return 0;
}
