import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { getDatabasePath } from "../identity.js";
import { resolveCodexBinary } from "../executables.js";
import { resolveCliPath } from "../service/spec.js";
import { MessageStore } from "../storage.js";
import { findCodexHost, isAlive } from "./processes.js";
import { WakeStore } from "./store.js";
import { Watcher, type WatchOptions } from "./watcher.js";

const execFileAsync = promisify(execFile);

const MAX_FAILURES = 3;

interface CodexHookInput {
  session_id?: string;
  transcript_path?: string | null;
  hook_event_name?: string;
  cwd?: string;
}

export function codexChatId(sessionId: string): string {
  return `codex:${sessionId}`;
}

/** Starts or stops the background watcher of one Codex chat. Must return at once: Codex waits for it. */
export function handleCodexHook(homeDir: string): void {
  const input = JSON.parse(fs.readFileSync(0, "utf8")) as CodexHookInput;
  if (!input.session_id) return;
  const chatId = codexChatId(input.session_id);
  const dbPath = getDatabasePath(homeDir);
  new MessageStore(dbPath).close();
  const store = new WakeStore(dbPath);
  try {
    if (input.hook_event_name === "SessionEnd") return store.remove(chatId);
    const hostPid = findCodexHost(process.ppid);
    if (hostPid === null) return;
    const known = store.chats().find((chat) => chat.chatId === chatId);
    if (known && known.hostPid === hostPid && isAlive(known.watcherPid)) return store.touch(chatId);
    startWatcher(homeDir, input.session_id, hostPid, input.transcript_path ?? "", input.cwd ?? "");
  } finally {
    store.close();
  }
}

function startWatcher(homeDir: string, sessionId: string, hostPid: number, transcriptPath: string, cwd: string): void {
  const args = [resolveCliPath(), "wake", "watch-codex", "--home", homeDir, "--session", sessionId];
  args.push("--host", String(hostPid), "--transcript", transcriptPath, "--cwd", cwd);
  spawn(process.execPath, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

/** Codex starts a turn with this message as soon as the chat is idle. */
async function queueMessage(sessionId: string, message: string): Promise<void> {
  await execFileAsync(resolveCodexBinary(), ["queue", "--thread", sessionId, "--message", message], {
    timeout: 30_000,
  });
}

export async function watchCodexChat(
  sessionId: string,
  options: Omit<WatchOptions, "chatId">,
  send: typeof queueMessage = queueMessage
): Promise<void> {
  const chatId = codexChatId(sessionId);
  const watcher = new Watcher({ ...options, chatId });
  let failures = 0;
  try {
    for (let wakeUp = await watcher.next(); wakeUp; wakeUp = await watcher.next()) {
      try {
        await send(sessionId, wakeUp.notice);
        failures = 0;
      } catch {
        watcher.store.release(wakeUp.messageIds);
        failures += 1;
        // Let another chat, or the AgentMesh app, tell the user instead.
        if (failures >= MAX_FAILURES) return watcher.store.remove(chatId);
      }
    }
  } finally {
    watcher.store.close();
  }
}
