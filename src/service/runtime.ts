import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { CommandResult, CommandRunner } from "./types.js";

/** Written into every definition so we never overwrite or delete a file we did not create. */
export const MANAGED_MARKER = "Managed by agentmesh service install";

const COMMAND_TIMEOUT_MS = 30_000;

/** systemctl --user needs XDG_RUNTIME_DIR, which some SSH and cron sessions do not set. */
function supervisorEnv(): NodeJS.ProcessEnv {
  const uid = process.getuid?.();
  if (process.env.XDG_RUNTIME_DIR || uid === undefined) return process.env;
  const runtimeDir = `/run/user/${uid}`;
  return fs.existsSync(runtimeDir)
    ? { ...process.env, XDG_RUNTIME_DIR: runtimeDir }
    : process.env;
}

export const runCommand: CommandRunner = (command, args): CommandResult => {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: COMMAND_TIMEOUT_MS,
    env: supervisorEnv(),
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.error ? result.error.message : (result.stderr ?? ""),
  };
};

export function runOrThrow(run: CommandRunner, command: string, args: string[]): string {
  const result = run(command, args);
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
    throw new Error(`"${command} ${args.join(" ")}" failed: ${detail}`);
  }
  return result.stdout;
}

export function assertManagedOrAbsent(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  if (!fs.readFileSync(filePath, "utf8").includes(MANAGED_MARKER)) {
    throw new Error(
      `${filePath} exists but was not created by agentmesh. Move it away first, then retry.`
    );
  }
}

/** Write then rename, so the supervisor never reads a half-written definition. */
export function writeDefinition(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, content, { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
}

export function assertSingleLine(value: string): string {
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`Control characters are not allowed in service settings: ${JSON.stringify(value)}`);
  }
  return value;
}
