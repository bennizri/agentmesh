import { execFileSync } from "node:child_process";

interface ProcessInfo {
  parentPid: number;
  command: string;
}

export type ProcessLookup = (pid: number) => ProcessInfo | null;

/** Chats that stay open and wait for the user. Unknown programs are left alone. */
const CHAT_ENTRYPOINTS = new Set(["cli", "t3-code", "claude-vscode", "claude-desktop"]);

const MAX_ANCESTORS = 30;

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

const lookupWithPs: ProcessLookup = (pid) => {
  if (process.platform === "win32") return null;
  try {
    const line = execFileSync("ps", ["-ww", "-o", "ppid=,args=", "-p", String(pid)], {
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
      return args.some((arg) => arg === "exec" || arg === "e" || arg === "review") ? null : pid;
    }
    pid = info.parentPid;
  }
  return 0;
}
