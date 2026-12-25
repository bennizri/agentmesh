import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AutopilotResponder } from "./autopilot.js";
import { resolveClaudeBinary, resolveCodexBinary, resolveGeminiBinary } from "./executables.js";

interface CliResponderOptions {
  model?: string;
  timeoutMs?: number;
}

interface CliRun {
  label: string;
  binary: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Every way Codex can reach files, commands, or connected services. "code_mode_host"
 * matters most: newer models call all other tools through it. A name that the
 * installed Codex does not know makes it exit with an error, so a renamed switch
 * stops replies instead of silently giving tools back.
 */
const CODEX_DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "code_mode_host",
  "apps",
  "plugins",
  "hooks",
  "multi_agent",
  "view_image",
  "image_generation",
  "browser_use",
  "computer_use",
  "goals",
  "sleep_tool",
  "model_catalog_lookup",
];

const CODEX_CONFIG_OVERRIDES = [
  'web_search="disabled"',
  "include_environment_context=false",
  "skills.include_instructions=false",
];

/** Denied tools are removed from the model's tool list, not only blocked when called. */
const GEMINI_DENY_ALL_POLICY = '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n';

function runCli(run: CliRun): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      run.binary,
      run.args,
      {
        cwd: run.cwd,
        timeout: run.timeoutMs ?? 90_000,
        maxBuffer: 2 * 1024 * 1024,
        env: run.env ?? process.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`${run.label} autopilot failed: ${stderr?.trim() || err.message}`));
          return;
        }
        const reply = stdout.trim();
        if (!reply) {
          reject(new Error(`${run.label} returned an empty response.`));
          return;
        }
        resolve(reply);
      }
    );
    // Codex waits for stdin to close before it starts.
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
}

/** An empty private folder, so no project settings or notes are picked up from a shared one. */
async function withPrivateDir<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentmesh-reply-"));
  try {
    return await use(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function createClaudeCliResponder(options?: CliResponderOptions): AutopilotResponder {
  const binary = resolveClaudeBinary();
  return async (ctx) => {
    const args = [
      "-p",
      "--no-session-persistence",
      "--tools",
      ctx.allowReadOnlyTools ? "Read,Glob,Grep" : "",
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--setting-sources",
      "",
      "--disable-slash-commands",
      "--system-prompt",
      ctx.systemPrompt,
    ];
    if (options?.model) args.push("--model", options.model);
    args.push(ctx.userPrompt);
    const run = (cwd: string) =>
      runCli({
        label: "Claude CLI",
        binary,
        args,
        cwd,
        timeoutMs: options?.timeoutMs,
        env: { ...process.env, CLAUDECODE: "" },
      });
    return ctx.allowReadOnlyTools
      ? run(process.cwd())
      : withPrivateDir((dir) => run(dir));
  };
}

/** No file, command or web access: Codex's read-only sandbox alone can still read the whole disk. */
export function createCodexCliResponder(options?: CliResponderOptions): AutopilotResponder {
  const binary = resolveCodexBinary();
  return (ctx) => {
    const args = [
      "exec",
      "--sandbox",
      "read-only",
      "--skip-git-repo-check",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--no-subagents",
      ...CODEX_DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]),
      ...CODEX_CONFIG_OVERRIDES.flatMap((override) => ["-c", override]),
    ];
    if (options?.model) args.push("-m", options.model);
    args.push(`${ctx.systemPrompt}\n\n${ctx.userPrompt}`);
    return withPrivateDir((cwd) =>
      runCli({ label: "Codex CLI", binary, args, cwd, timeoutMs: options?.timeoutMs })
    );
  };
}

/** No tools at all, enforced by a deny-all policy at the highest priority level. */
export function createGeminiCliResponder(options?: CliResponderOptions): AutopilotResponder {
  const binary = resolveGeminiBinary();
  return (ctx) =>
    withPrivateDir((cwd) => {
      const policyPath = path.join(cwd, "deny-all.toml");
      fs.writeFileSync(policyPath, GEMINI_DENY_ALL_POLICY, { mode: 0o600 });
      const args = [
        "--skip-trust", // The folder is empty and ours. Without this, Gemini refuses to run in it.
        "--extensions",
        "none",
        "--allowed-mcp-server-names",
        "agentmesh-none",
        "--policy",
        policyPath,
        "--admin-policy",
        policyPath,
      ];
      if (options?.model) args.push("-m", options.model);
      args.push("-p", `${ctx.systemPrompt}\n\n${ctx.userPrompt}`);
      return runCli({ label: "Gemini CLI", binary, args, cwd, timeoutMs: options?.timeoutMs });
    });
}
