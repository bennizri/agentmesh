import { spawn } from "node:child_process";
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
import {
  createClaudeCliResponder,
  createCodexCliResponder,
  createGeminiCliResponder,
} from "./cli-responders.js";
import { findExecutableOnPath } from "./executables.js";

export {
  createClaudeCliResponder,
  createCodexCliResponder,
  createGeminiCliResponder,
} from "./cli-responders.js";
export { resolveClaudeBinary, resolveCodexBinary, resolveGeminiBinary } from "./executables.js";

/** Codex and Gemini cannot limit reads to one folder the way Claude can, so they never get tools. */
export function supportsReadOnlyTools(kind: AutopilotProviderKind): boolean {
  return kind === "claude" || kind === "custom";
}

/** What a peer's message can reach, printed when autopilot starts. */
export function describeProviderAccess(kind: AutopilotProviderKind): string {
  switch (kind) {
    case "claude":
      return "0 MCP servers | 0 user settings | COLLEAGUE=0 tools";
    case "codex":
      return "0 MCP servers | no file, command or web access | your global AGENTS.md is still sent to the model";
    case "gemini":
      return "0 MCP servers | no file, command or web access | your global GEMINI.md is still sent to the model";
    case "openai":
      return "0 tools (plain API call)";
    case "custom":
      return "NOT restricted by agentmesh: your command decides what it can access";
  }
}

export interface ProviderDetection {
  kind: AutopilotProviderKind;
  label: string;
  available: boolean;
  detail: string;
}

const LOCAL_HTTP_URL_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;

export const ALLOWED_UI_API_KEY_ENVS: ReadonlySet<string> = new Set([
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GROQ_API_KEY",
  "TOGETHER_API_KEY",
  "MISTRAL_API_KEY",
  "DEEPSEEK_API_KEY",
  "OLLAMA_API_KEY",
]);

export function isAllowedUiApiKeyEnv(envName: string): boolean {
  const trimmed = envName.trim();
  return (
    ALLOWED_UI_API_KEY_ENVS.has(trimmed) ||
    /^AGENTMESH_[A-Z0-9_]+$/.test(trimmed)
  );
}

export function isSafeOpenAiBaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    return parsed.protocol === "http:" && LOCAL_HTTP_URL_RE.test(rawUrl);
  } catch {
    return false;
  }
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
    config?.baseUrl && LOCAL_HTTP_URL_RE.test(config.baseUrl)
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

const CLI_PROVIDERS: ReadonlySet<AutopilotProviderKind> = new Set(["claude", "codex", "gemini"]);

/** Uses another installed AI program when the chosen one is not on this computer. */
export function withInstalledProvider(
  config: AutopilotConfig,
  detected: ProviderDetection[] = detectAvailableProviders(config)
): AutopilotConfig {
  const programs = detected.filter((p) => CLI_PROVIDERS.has(p.kind));
  if (!CLI_PROVIDERS.has(config.provider) || programs.find((p) => p.kind === config.provider)?.available) return config;
  const other = programs.find((p) => p.available);
  // A model name belongs to one provider.
  return other ? { ...config, provider: other.kind, model: undefined } : config;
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
    const isLocal = LOCAL_HTTP_URL_RE.test(baseUrl);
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

      // A command may exit without reading the prompt. Its exit code and output decide the result.
      child.stdin.on("error", () => {});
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
