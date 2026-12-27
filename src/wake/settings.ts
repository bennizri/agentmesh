import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveCliPath, resolveNodePath } from "../service/spec.js";

type Json = Record<string, unknown>;
interface HookGroup {
  hooks?: Array<{ command?: string }>;
}

/** About 23 days. Claude Code's timer cannot hold more than 2^31 ms. */
const CLAUDE_TIMEOUT_SECONDS = 2_000_000;

const OURS = / wake (watch|codex-hook)(\s|$)/;

/** A coding agent whose open chats can be woken. */
export interface WakeTarget {
  label: string;
  file: string;
  events: string[];
  subcommand: "watch" | "codex-hook";
  hook: Json;
}

export function wakeTargets(env: NodeJS.ProcessEnv = process.env): WakeTarget[] {
  return [
    {
      label: "Claude Code",
      file: path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json"),
      // Stop and StopFailure watch again after each turn, the others when a chat opens or is used.
      events: ["SessionStart", "UserPromptSubmit", "Stop", "StopFailure"],
      subcommand: "watch",
      hook: { asyncRewake: true, timeout: CLAUDE_TIMEOUT_SECONDS },
    },
    {
      label: "Codex",
      file: path.join(env.CODEX_HOME || path.join(os.homedir(), ".codex"), "hooks.json"),
      events: ["SessionStart", "UserPromptSubmit", "SessionEnd"],
      subcommand: "codex-hook",
      hook: { timeout: 10 },
    },
  ];
}

/** Only agents that were used on this computer. */
export function usedTargets(): WakeTarget[] {
  return wakeTargets().filter((target) => fs.existsSync(path.dirname(target.file)));
}

export function isDefaultHome(homeDir: string): boolean {
  return path.resolve(homeDir) === path.join(os.homedir(), ".agentmesh");
}

export function buildHookCommand(
  target: Pick<WakeTarget, "subcommand">,
  homeDir: string,
  cliPath: string = resolveCliPath(),
  platform: NodeJS.Platform = process.platform
): string {
  const home = isDefaultHome(homeDir) ? null : path.resolve(homeDir);
  if (platform === "win32") {
    // Plain "node" and forward slashes work in Git Bash and in PowerShell.
    const quote = (value: string): string => `"${value.replace(/\\/g, "/")}"`;
    return `node ${quote(cliPath)} wake ${target.subcommand}${home ? ` --home ${quote(home)}` : ""}`;
  }
  const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;
  return `${quote(resolveNodePath())} ${quote(cliPath)} wake ${target.subcommand}${home ? ` --home ${quote(home)}` : ""}`;
}

function readSettings(file: string): Json {
  if (!fs.existsSync(file)) return {};
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "") || "{}");
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file} is not a JSON object.`);
  }
  return parsed as Json;
}

/** Replaces the file in one step, and keeps it a symlink if it is one. */
function writeSettings(file: string, settings: Json): void {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : 0o600;
  const temporary = `${target}.agentmesh-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode });
  fs.renameSync(temporary, target);
}

function withoutOurs(groups: unknown): HookGroup[] {
  if (!Array.isArray(groups)) return [];
  return (groups as HookGroup[]).flatMap((group) => {
    if (!group.hooks?.some((hook) => OURS.test(hook.command ?? ""))) return [group];
    const hooks = group.hooks.filter((hook) => !OURS.test(hook.command ?? ""));
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
}

export function installedEvents({ file, events }: WakeTarget): string[] {
  const hooks = (readSettings(file).hooks ?? {}) as Record<string, HookGroup[]>;
  return events.filter((event) =>
    hooks[event]?.some((group) => group.hooks?.some((hook) => OURS.test(hook.command ?? "")))
  );
}

/** Hooks hold full paths, which go stale when Node or AgentMesh moves. */
function hasMissingFiles({ file, events }: WakeTarget): boolean {
  const hooks = (readSettings(file).hooks ?? {}) as Record<string, HookGroup[]>;
  return events
    .flatMap((event) => (hooks[event] ?? []).flatMap((group) => group.hooks ?? []))
    .map((hook) => hook.command ?? "")
    .filter((command) => OURS.test(command) && !command.includes("\\'"))
    .flatMap((command) => [...command.matchAll(/'([^']+)'|"([^"]+)"/g)].map((match) => match[1] ?? match[2] ?? ""))
    .some((quoted) => !fs.existsSync(quoted));
}

export function isInstalled(target: WakeTarget): boolean {
  return installedEvents(target).length === target.events.length && !hasMissingFiles(target);
}

/** Adds the hooks, or updates them. Every other setting stays as it was. */
export function installHooks(target: WakeTarget, command: string): void {
  const settings = readSettings(target.file);
  const hooks = { ...((settings.hooks ?? {}) as Json) };
  for (const event of target.events) {
    const ours = { type: "command", command, ...target.hook };
    hooks[event] = [...withoutOurs(hooks[event]), { hooks: [ours] }];
  }
  writeSettings(target.file, { ...settings, hooks });
}

export function uninstallHooks(target: WakeTarget): boolean {
  const { file, events } = target;
  if (installedEvents(target).length === 0) return false;
  const { hooks: current, ...settings } = readSettings(file);
  const hooks = { ...(current as Json) };
  for (const event of events) {
    if (!hooks[event]) continue;
    const rest = withoutOurs(hooks[event]);
    if (rest.length > 0) hooks[event] = rest;
    else delete hooks[event];
  }
  writeSettings(file, Object.keys(hooks).length > 0 ? { ...settings, hooks } : settings);
  return true;
}
