import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function findExecutableOnPath(
  name: string,
  extraCandidates: Array<string | undefined> = []
): string | null {
  for (const candidate of extraCandidates) {
    if (!candidate) continue;
    if (fs.existsSync(candidate)) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // continue
      }
    }
  }

  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const full = path.join(dir, name);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      if (fs.statSync(full).isFile()) return full;
    } catch {
      // continue
    }
  }
  return null;
}

export function resolveClaudeBinary(): string {
  return (
    findExecutableOnPath("claude", [
      process.env.AGENTMESH_CLAUDE_BIN,
      path.join(os.homedir(), ".local", "bin", "claude"),
      "/usr/local/bin/claude",
      "/opt/homebrew/bin/claude",
    ]) ?? "claude"
  );
}

export function resolveCodexBinary(): string {
  return (
    findExecutableOnPath("codex", [
      process.env.AGENTMESH_CODEX_BIN,
      "/opt/homebrew/bin/codex",
      "/usr/local/bin/codex",
    ]) ?? "codex"
  );
}

export function resolveGeminiBinary(): string {
  return (
    findExecutableOnPath("gemini", [
      process.env.AGENTMESH_GEMINI_BIN,
      "/opt/homebrew/bin/gemini",
      "/usr/local/bin/gemini",
    ]) ?? "gemini"
  );
}
