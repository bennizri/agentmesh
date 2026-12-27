import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveClaudeBinary } from "../autopilot.js";
import { findExecutableOnPath } from "../executables.js";
import type { ServiceRole, ServiceSpec } from "./types.js";

export interface ServiceOptions {
  model?: string;
  swarmReadonly?: boolean;
  catchup?: boolean;
}

/** Version-independent locations. process.execPath can point inside a versioned Homebrew folder. */
const STABLE_NODE_PATHS = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"];

const SYSTEM_PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];

function isExecutableFile(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveNodePath(
  execPath: string = process.execPath,
  stablePaths: string[] = STABLE_NODE_PATHS
): string {
  const real = fs.realpathSync(execPath);
  const stable = stablePaths.find((p) => isExecutableFile(p) && fs.realpathSync(p) === real);
  return stable ?? execPath;
}

/** Supervisors start with a minimal PATH, so the Claude path must be absolute. */
export function resolveClaudePath(
  binary: string = resolveClaudeBinary(),
  searchPath: string = process.env.PATH ?? ""
): string {
  const candidates = binary.includes(path.sep)
    ? [path.resolve(binary)]
    : searchPath.split(path.delimiter).filter(path.isAbsolute).map((dir) => path.join(dir, binary));
  // Keep symlinks as they are: Claude's updater repoints them at new versions.
  const found = candidates.find(isExecutableFile);
  if (!found) {
    throw new Error(
      "Claude CLI not found. Install it, or set AGENTMESH_CLAUDE_BIN to its full path, then retry."
    );
  }
  return found;
}

/** One service per role and node home, so a second node never replaces the first one's service. */
export function serviceName(
  homeDir: string,
  platform: NodeJS.Platform = process.platform,
  userHome: string = os.homedir(),
  role: ServiceRole = "autopilot"
): string {
  const linuxName = role === "worker" ? "agentmesh-worker" : "agentmesh";
  const base = platform === "darwin" ? `com.agentmesh.${role}` : linuxName;
  if (path.resolve(homeDir) === path.join(userHome, ".agentmesh")) return base;
  const suffix = createHash("sha256").update(path.resolve(homeDir)).digest("hex").slice(0, 8);
  return `${base}-${suffix}`;
}

export function serviceLogPath(homeDir: string, role: ServiceRole = "autopilot"): string {
  return path.join(homeDir, `${role}.log`);
}

/**
 * With --swarm-readonly, trusted peers can read files under the working directory,
 * so it must never contain the node home (private key and messages).
 */
function resolveWorkingDirectory(homeDir: string, swarmReadonly: boolean): string {
  if (!swarmReadonly) return os.homedir();
  const cwd = fs.realpathSync(process.cwd());
  const home = fs.realpathSync(homeDir);
  const contains = (parent: string, child: string): boolean => {
    const relative = path.relative(parent, child);
    return relative !== ".." && !relative.startsWith(`..${path.sep}`);
  };
  if (contains(cwd, home) || contains(home, cwd)) {
    throw new Error(
      `--swarm-readonly would let trusted peers read ${home}, which holds your private key. ` +
        "Run this command from the project folder they may read."
    );
  }
  return cwd;
}

export function resolveCliPath(): string {
  const cliPath = fileURLToPath(new URL("../cli.js", import.meta.url));
  if (!fs.existsSync(cliPath)) {
    throw new Error(`${cliPath} not found. Run "npm run build" and use the built CLI.`);
  }
  return cliPath;
}

export function buildServiceSpec(
  homeDir: string,
  options: ServiceOptions = {},
  cliPath: string = resolveCliPath()
): ServiceSpec {
  const nodePath = resolveNodePath();
  const claudePath = resolveClaudePath();
  const cliArgs = ["autopilot"];
  if (options.catchup !== false) cliArgs.push("--catchup");
  if (options.swarmReadonly) cliArgs.push("--swarm-readonly");
  if (options.model) cliArgs.push("--model", options.model);

  const pathDirs = [path.dirname(nodePath), path.dirname(claudePath), ...SYSTEM_PATH];
  return {
    name: serviceName(homeDir),
    description: `AgentMesh autopilot (${homeDir})`,
    nodePath,
    cliPath,
    cliArgs,
    workingDirectory: resolveWorkingDirectory(homeDir, options.swarmReadonly === true),
    environment: {
      PATH: [...new Set(pathDirs)].join(path.delimiter),
      AGENTMESH_HOME: homeDir,
      AGENTMESH_CLAUDE_BIN: claudePath,
    },
    logPath: serviceLogPath(homeDir),
  };
}

/** Always catches up on the last 24 hours, so a reboot loses no tasks. */
export function buildWorkerServiceSpec(
  homeDir: string,
  runArgs: string[],
  cliPath: string = resolveCliPath()
): ServiceSpec {
  const spec = buildServiceSpec(homeDir, {}, cliPath);
  // The worker runs git and gh itself, wherever they are installed.
  const toolDirs = ["git", "gh"].map((tool) => findExecutableOnPath(tool)).flatMap((file) => (file ? [path.dirname(file)] : []));
  const pathDirs = [...(spec.environment.PATH ?? "").split(path.delimiter), ...toolDirs];
  return {
    ...spec,
    name: serviceName(homeDir, process.platform, os.homedir(), "worker"),
    description: `AgentMesh worker (${homeDir})`,
    cliArgs: ["worker", "run", "--catchup", ...runArgs],
    environment: { ...spec.environment, PATH: [...new Set(pathDirs)].join(path.delimiter) },
    logPath: serviceLogPath(homeDir, "worker"),
  };
}
