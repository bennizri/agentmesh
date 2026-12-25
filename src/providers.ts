import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AutopilotConfig,
  AutopilotProviderKind,
} from "./identity.js";
import type {
  AutopilotResponder,
  AutopilotResponderContext,
} from "./autopilot.js";

function findExecutableOnPath(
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

export interface ProviderDetection {
  kind: AutopilotProviderKind;
  label: string;
  available: boolean;
  detail: string;
}

export function detectAvailableProviders(
  config?: AutopilotConfig
): ProviderDetection[] {
  const claudeFound = findExecutableOnPath("claude", [
    process.env.AGENTMESH_CLAUDE_BIN,
    path.join(os.homedir(), ".local", "bin", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ]);
  const codexFound = findExecutableOnPath("codex", [
    process.env.AGENTMESH_CODEX_BIN,
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
  ]);
  const geminiFound = findExecutableOnPath("gemini", [
    process.env.AGENTMESH_GEMINI_BIN,
    "/opt/homebrew/bin/gemini",
    "/usr/local/bin/gemini",
  ]);
  const apiKeyEnv = config?.apiKeyEnv || "OPENAI_API_KEY";
  const hasOpenAiKey = Boolean(process.env[apiKeyEnv]);
  const isLocalBase = Boolean(
    config?.baseUrl &&
      /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(config.baseUrl)
  );

  return [
    {
      kind: "claude",
      label: "Claude Code CLI",
      available: Boolean(claudeFound),
      detail: claudeFound ?? "claude CLI not found on PATH",
    },
    {
      kind: "codex",
      label: "OpenAI Codex CLI",
      available: Boolean(codexFound),
      detail: codexFound ?? "codex CLI not found on PATH",
    },
    {
      kind: "gemini",
      label: "Google Gemini CLI",
      available: Boolean(geminiFound),
      detail: geminiFound ?? "gemini CLI not found on PATH",
    },
    {
      kind: "openai",
      label: "OpenAI-Compatible API / Ollama",
      available: hasOpenAiKey || isLocalBase,
      detail: isLocalBase
        ? `Local endpoint (${config?.baseUrl})`
        : hasOpenAiKey
          ? `Using env ${apiKeyEnv}`
          : `Set ${apiKeyEnv} or local Ollama baseUrl`,
    },
    {
      kind: "custom",
      label: "Custom Command / Agent",
      available: Boolean(config?.customCommand),
      detail: config?.customCommand ?? "Configure custom executable path",
    },
  ];
}

export function createClaudeCliResponder(options?: {
  model?: string;
  timeoutMs?: number;
}): AutopilotResponder {
  const claudeBin = resolveClaudeBinary();
  const timeoutMs = options?.timeoutMs ?? 90_000;

  return async (ctx: AutopilotResponderContext): Promise<string> => {
    const toolsArg = ctx.allowReadOnlyTools ? "Read,Glob,Grep" : "";
    const args: string[] = [
      "-p",
      "--no-session-persistence",
      "--tools",
      toolsArg,
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--setting-sources",
      "",
      "--disable-slash-commands",
      "--system-prompt",
      ctx.systemPrompt,
    ];

    if (options?.model) {
      args.push("--model", options.model);
    }

    args.push(ctx.userPrompt);

    return new Promise<string>((resolve, reject) => {
      execFile(
        claudeBin,
        args,
        {
          cwd: ctx.allowReadOnlyTools ? process.cwd() : os.tmpdir(),
          timeout: timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
          env: {
            ...process.env,
            CLAUDECODE: "",
          },
        },
        (err, stdout, stderr) => {
          if (err) {
            const detail = stderr?.trim() || err.message;
            reject(new Error(`Claude CLI autopilot failed: ${detail}`));
            return;
          }
          const reply = stdout.trim();
          if (!reply) {
            reject(new Error("Claude CLI returned an empty response."));
            return;
          }
          resolve(reply);
        }
      );
    });
  };
}

export function createCodexCliResponder(options?: {
  model?: string;
  timeoutMs?: number;
}): AutopilotResponder {
  const codexBin = resolveCodexBinary();
  const timeoutMs = options?.timeoutMs ?? 90_000;

  return async (ctx: AutopilotResponderContext): Promise<string> => {
    const combinedPrompt = `${ctx.systemPrompt}\n\n${ctx.userPrompt}`;
    const args: string[] = [
      "exec",
      "--sandbox",
      "read-only",
      "--skip-git-repo-check",
    ];
    if (options?.model) {
      args.push("-m", options.model);
    }
    args.push(combinedPrompt);

    return new Promise<string>((resolve, reject) => {
      execFile(
        codexBin,
        args,
        {
          cwd: ctx.allowReadOnlyTools ? process.cwd() : os.tmpdir(),
          timeout: timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          if (err) {
            const detail = stderr?.trim() || err.message;
            reject(new Error(`Codex CLI autopilot failed: ${detail}`));
            return;
          }
          const reply = stdout.trim();
          if (!reply) {
            reject(new Error("Codex CLI returned an empty response."));
            return;
          }
          resolve(reply);
        }
      );
    });
  };
}

export function createGeminiCliResponder(options?: {
  model?: string;
  timeoutMs?: number;
}): AutopilotResponder {
  const geminiBin = resolveGeminiBinary();
  const timeoutMs = options?.timeoutMs ?? 90_000;

  return async (ctx: AutopilotResponderContext): Promise<string> => {
    const combinedPrompt = `${ctx.systemPrompt}\n\n${ctx.userPrompt}`;
    const args: string[] = ["-p", combinedPrompt];
    if (options?.model) {
      args.push("-m", options.model);
    }

    return new Promise<string>((resolve, reject) => {
      execFile(
        geminiBin,
        args,
        {
          cwd: ctx.allowReadOnlyTools ? process.cwd() : os.tmpdir(),
          timeout: timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          if (err) {
            const detail = stderr?.trim() || err.message;
            reject(new Error(`Gemini CLI autopilot failed: ${detail}`));
            return;
          }
          const reply = stdout.trim();
          if (!reply) {
            reject(new Error("Gemini CLI returned an empty response."));
            return;
          }
          resolve(reply);
        }
      );
    });
  };
}

export function createOpenAiCompatibleResponder(options?: {
  baseUrl?: string;
  model?: string;
  apiKeyEnv?: string;
  timeoutMs?: number;
}): AutopilotResponder {
  const baseUrl = (
    options?.baseUrl ||
    process.env.AGENTMESH_OPENAI_BASE_URL ||
    "https://api.openai.com/v1"
  ).replace(/\/+$/, "");
  const model = options?.model || "gpt-4o-mini";
  const apiKeyEnv = options?.apiKeyEnv || "OPENAI_API_KEY";
  const timeoutMs = options?.timeoutMs ?? 60_000;

  return async (ctx: AutopilotResponderContext): Promise<string> => {
    const apiKey = process.env[apiKeyEnv];
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);
    if (!apiKey && !isLocal) {
      throw new Error(
        `Missing API key in environment variable "${apiKeyEnv}" for OpenAI-compatible provider (${baseUrl}).`
      );
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: ctx.systemPrompt },
            { role: "user", content: ctx.userPrompt },
          ],
          temperature: 0.3,
        }),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(
          `OpenAI-compatible API error (${res.status}): ${errBody.slice(0, 240)}`
        );
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (!content) {
        throw new Error("OpenAI-compatible API returned an empty message.");
      }
      return content;
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createCustomCommandResponder(options: {
  customCommand: string;
  timeoutMs?: number;
}): AutopilotResponder {
  const timeoutMs = options.timeoutMs ?? 90_000;
  return async (ctx: AutopilotResponderContext): Promise<string> => {
    return new Promise<string>((resolve, reject) => {
      const child = spawn(options.customCommand, [], {
        cwd: ctx.allowReadOnlyTools ? process.cwd() : os.tmpdir(),
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          AGENTMESH_SYSTEM_PROMPT: ctx.systemPrompt,
          AGENTMESH_SENDER_NPUB: ctx.message.fromNpub,
          AGENTMESH_SENDER_NAME: ctx.senderContact?.name ?? "",
          AGENTMESH_SENDER_TRUST: ctx.senderContact?.trust ?? "UNKNOWN",
          AGENTMESH_THREAD_ID: ctx.message.threadId,
          AGENTMESH_MESSAGE_TYPE: ctx.message.type,
        },
      });

      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill("SIGKILL");
          reject(new Error(`Custom responder timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);

      child.stdout.on("data", (c: Buffer) => outChunks.push(c));
      child.stderr.on("data", (c: Buffer) => errChunks.push(c));
      child.on("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`Custom responder failed: ${err.message}`));
        }
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          const detail = Buffer.concat(errChunks).toString("utf-8").trim();
          reject(
            new Error(`Custom responder exited with code ${code}: ${detail}`)
          );
          return;
        }
        const reply = Buffer.concat(outChunks).toString("utf-8").trim();
        if (!reply) {
          reject(new Error("Custom responder returned empty output."));
          return;
        }
        resolve(reply);
      });

      child.stdin.write(ctx.userPrompt);
      child.stdin.end();
    });
  };
}

export function createProviderResponder(
  config: AutopilotConfig,
  timeoutMs?: number
): AutopilotResponder {
  switch (config.provider) {
    case "claude":
      return createClaudeCliResponder({ model: config.model, timeoutMs });
    case "codex":
      return createCodexCliResponder({ model: config.model, timeoutMs });
    case "gemini":
      return createGeminiCliResponder({ model: config.model, timeoutMs });
    case "openai":
      return createOpenAiCompatibleResponder({
        baseUrl: config.baseUrl,
        model: config.model,
        apiKeyEnv: config.apiKeyEnv,
        timeoutMs,
      });
    case "custom":
      if (!config.customCommand) {
        throw new Error(
          'Autopilot provider is "custom" but no customCommand executable is configured.'
        );
      }
      return createCustomCommandResponder({
        customCommand: config.customCommand,
        timeoutMs,
      });
  }
}
