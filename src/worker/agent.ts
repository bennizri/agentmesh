import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveClaudeBinary } from "../executables.js";

export interface CodingAgentRequest {
  cwd: string;
  /** Git folder of the main repo, so read-only git commands work inside the worktree. */
  repoGitDir: string;
  /** Writable folder shared between tasks for the npm cache. */
  cacheDir: string;
  prompt: string;
  systemPrompt: string;
  model?: string;
  signal: AbortSignal;
}

/** Does the work in `cwd` and returns a short summary. */
export type CodingAgent = (request: CodingAgentRequest) => Promise<string>;

// ponytail: one fixed limit; make it a flag if real tasks need longer.
const AGENT_TIMEOUT_MS = 60 * 60_000;

const TOOLS = "Read,Glob,Grep,Edit,Write,Bash,Agent";

/** Toolchains that live in the home folder. Everything else there is hidden from commands. */
const HOME_TOOLCHAINS = [
  ".nvm", ".volta", ".fnm", ".bun", ".deno", ".cargo", ".rustup", ".pyenv", ".rbenv", ".sdkman",
  "go", ".local/bin", ".local/lib", ".local/share/pnpm", ".local/share/fnm", ".local/share/uv",
];

const ALLOWED_DOMAINS = [
  "registry.npmjs.org",
  "nodejs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
];

/**
 * Commands run in Claude Code's OS sandbox and it must be available: they write only inside
 * the worktree, see no other files in the home folder, and reach only package registries.
 * The file tools are limited to the worktree by normal permissions, which `-p` cannot grant.
 */
export function sandboxSettings(request: Pick<CodingAgentRequest, "cwd" | "repoGitDir" | "cacheDir">): object {
  const home = os.homedir();
  const toolchains = HOME_TOOLCHAINS.map((dir) => path.join(home, dir)).filter((dir) => fs.existsSync(dir));
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: {
        allowWrite: [request.cacheDir],
        denyRead: [home],
        allowRead: [request.cwd, request.repoGitDir, request.cacheDir, ...toolchains],
      },
      network: { strictAllowlist: true, allowedDomains: ALLOWED_DOMAINS },
    },
  };
}

const PASSED_ENV = /^(HOME|USER|LOGNAME|PATH|SHELL|LANG|LC_\w+|TMPDIR|TERM|ANTHROPIC_\w+|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CONFIG_DIR)$/;

/** Only what Claude needs to start and sign in. The operator's other secrets stay out. */
export function agentEnv(source: NodeJS.ProcessEnv, cacheDir: string): NodeJS.ProcessEnv {
  const kept = Object.entries(source).filter(([key]) => PASSED_ENV.test(key));
  return {
    ...Object.fromEntries(kept),
    npm_config_cache: cacheDir,
    // git and npm fail instead of skipping these files when the sandbox hides them.
    npm_config_userconfig: "/dev/null",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

export const runClaudeAgent: CodingAgent = (request) => {
  const args = [
    "-p",
    "--no-session-persistence",
    "--tools", TOOLS,
    "--allowedTools", "Bash,Agent",
    "--permission-mode", "acceptEdits",
    "--strict-mcp-config",
    "--mcp-config", '{"mcpServers":{}}',
    "--setting-sources", "",
    "--disable-slash-commands",
    "--settings", JSON.stringify(sandboxSettings(request)),
    "--append-system-prompt", request.systemPrompt,
  ];
  if (request.model) args.push("--model", request.model);
  fs.mkdirSync(request.cacheDir, { recursive: true });

  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      resolveClaudeBinary(),
      args,
      {
        cwd: request.cwd,
        env: agentEnv(process.env, request.cacheDir),
        timeout: AGENT_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        signal: request.signal,
      },
      (err, stdout, stderr) => {
        if (request.signal.aborted) return reject(new Error("The task was stopped."));
        if (err?.killed) return reject(new Error(`The agent ran longer than ${AGENT_TIMEOUT_MS / 60_000} minutes.`));
        const output = stdout.trim();
        if (err) return reject(new Error(`The agent failed: ${stderr.trim() || output || err.message}`.slice(0, 1_000)));
        resolve(output || "(the agent gave no summary)");
      }
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(request.prompt);
  });
};
