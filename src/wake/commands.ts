import fs from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { configExists, getDatabasePath, getNodeHome, loadConfig } from "../identity.js";
import { MessageStore } from "../storage.js";
import { isOpenChat } from "./processes.js";
import {
  buildHookCommand,
  installHooks,
  isDefaultHome,
  isInstalled,
  uninstallHooks,
  usedTargets,
  type WakeTarget,
} from "./settings.js";
import { handleCodexHook, watchCodexChat } from "./codex.js";
import { WakeStore } from "./store.js";
import { watchInbox } from "./watcher.js";

/** Claude Code shows a background hook's stderr to the agent and wakes it on this exit code. */
const WAKE_EXIT_CODE = 2;

/** Left by `wake uninstall`, so the choice survives the next start. */
function optOutPath(homeDir: string): string {
  return path.join(homeDir, "wake-disabled");
}

function describeReplies(homeDir: string): string {
  return configExists(homeDir) && loadConfig(homeDir).security.autopilotEnabled
    ? "sent automatically"
    : "sent only after you approve them";
}

function install(target: WakeTarget, homeDir: string): void {
  installHooks(target, buildHookCommand(target, homeDir));
  console.log(`${target.label} chats now wake up when a message arrives (hooks added to ${target.file}).`);
  if (target.subcommand === "codex-hook") {
    console.log('Codex asks you to approve new hooks once: type "/hooks" in a Codex chat.');
  }
}

/** Turns wake-ups on unless the user turned them off. Never stops the command that calls it. */
export function ensureWakeInstalled(homeDir: string = getNodeHome()): void {
  if (!isDefaultHome(homeDir) || fs.existsSync(optOutPath(homeDir))) return;
  for (const target of usedTargets()) {
    try {
      if (isInstalled(target)) continue;
      install(target, homeDir);
      console.log('Reopen chats that are already open. To turn this off: "agentmesh wake uninstall".');
    } catch (err) {
      console.error(`[WARN] Could not turn on wake-ups for ${target.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Chats that are already open stop waiting too. */
function stopWatchers(homeDir: string): void {
  if (!fs.existsSync(getDatabasePath(homeDir))) return;
  new MessageStore(getDatabasePath(homeDir)).close();
  const store = new WakeStore(getDatabasePath(homeDir));
  store.removeAll();
  store.close();
}

function canWatch(homeDir: string): boolean {
  return configExists(homeDir) && !fs.existsSync(optOutPath(homeDir));
}

async function runWatch(opts: { home?: string }): Promise<void> {
  const homeDir = opts.home ?? getNodeHome();
  const claudePid = Number(process.env.CLAUDE_PID);
  if (!claudePid || !canWatch(homeDir)) return;
  if (!isOpenChat(claudePid, process.env.CLAUDE_CODE_ENTRYPOINT)) return;
  const input = JSON.parse(fs.readFileSync(0, "utf8")) as { transcript_path?: string; cwd?: string };
  const notice = await watchInbox({
    homeDir,
    chatId: `claude:${claudePid}`,
    hostPid: claudePid,
    transcriptPath: input.transcript_path ?? "",
    cwd: input.cwd,
  });
  if (!notice) return;
  process.stderr.write(`${notice}\n`);
  process.exitCode = WAKE_EXIT_CODE;
}

export function registerWakeCommands(program: Command): void {
  const wake = program
    .command("wake")
    .description("Wake an open Claude Code or Codex chat when a message arrives");

  wake
    .command("install")
    .description("Turn wake-ups on (adds hooks to Claude Code and Codex)")
    .action(() => {
      const homeDir = getNodeHome();
      if (!configExists(homeDir)) throw new Error('Run "agentmesh init" or "agentmesh connect" first.');
      const targets = usedTargets();
      if (targets.length === 0) throw new Error("Neither Claude Code nor Codex was found on this computer.");
      for (const target of targets) install(target, homeDir);
      fs.rmSync(optOutPath(homeDir), { force: true });
      console.log("Reopen chats that are already open.");
      console.log(`Replies: ${describeReplies(homeDir)}`);
    });

  wake
    .command("uninstall")
    .description("Turn wake-ups off and keep them off")
    .action(() => {
      const homeDir = getNodeHome();
      const removed = usedTargets().filter(uninstallHooks).length > 0;
      if (fs.existsSync(homeDir)) fs.writeFileSync(optOutPath(homeDir), "");
      stopWatchers(homeDir);
      console.log(removed ? "Wake-ups are off." : "Wake-ups were not installed. They stay off.");
    });

  wake
    .command("status")
    .description("Show whether wake-ups are on")
    .action(() => {
      for (const target of usedTargets()) {
        console.log(`${target.label}: ${isInstalled(target) ? "wakes up" : "off"}`);
      }
      console.log(`Replies: ${describeReplies(getNodeHome())}`);
    });

  wake
    .command("watch", { hidden: true })
    .description("Used by the hooks: wait for a message, then wake the chat")
    .option("--home <path>", "Node home")
    .action(runWatch);
  wake
    .command("codex-hook", { hidden: true })
    .description("Used by the Codex hooks: watch this chat in the background")
    .option("--home <path>", "Node home")
    .action((opts: { home?: string }) => {
      const homeDir = opts.home ?? getNodeHome();
      if (canWatch(homeDir)) handleCodexHook(homeDir);
    });

  wake
    .command("watch-codex", { hidden: true })
    .requiredOption("--home <path>")
    .requiredOption("--session <id>")
    .requiredOption("--host <pid>")
    .requiredOption("--transcript <path>")
    .option("--cwd <path>")
    .action((opts: { home: string; session: string; host: string; transcript: string; cwd?: string }) =>
      watchCodexChat(opts.session, {
        homeDir: opts.home,
        hostPid: Number(opts.host),
        transcriptPath: opts.transcript,
        cwd: opts.cwd,
      })
    );
}
