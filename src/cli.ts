#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import {
  AutopilotEngine,
  isRecentEnoughToAnswer,
  MAX_QUESTION_AGE_MS,
} from "./autopilot.js";
import {
  addContact,
  AUTOPILOT_PROVIDERS,
  configExists,
  findContactByNpub,
  getConfigPath,
  getDatabasePath,
  getNodeHome,
  initIdentity,
  isValidAutopilotProvider,
  isValidTrustLevel,
  loadConfig,
  parseCommaSeparated,
  saveConfig,
  setAutopilotEnabled,
  setContactBlocked,
  TRUST_LEVELS,
  type AutopilotConfig,
} from "./identity.js";
import { startMcpServer } from "./mcp-server.js";
import { NostrClient } from "./nostr.js";
import { approveAndRelay } from "./approvals.js";
import { createInviteLink } from "./pairing.js";
import {
  isValidMessageType,
  MESSAGE_TYPES,
} from "./protocol.js";
import { registerServiceCommands } from "./service/commands.js";
import { takeConversationFromCli } from "./wake/owner.js";
import { ensureWakeInstalled, registerWakeCommands } from "./wake/commands.js";
import { registerWorkerCommands } from "./worker/commands.js";
import { describeProviderAccess, supportsReadOnlyTools, withInstalledProvider } from "./providers.js";
import { startPrivateRelay } from "./relay.js";
import { maskRelayUrl } from "./relay-validate.js";
import { MessageStore } from "./storage.js";
import { startUiServer } from "./ui-server.js";

const program = new Command();

program
  .name("agentmesh")
  .description(
    "Decentralized P2P communication mesh and MCP server for AI coding agents over Nostr"
  )
  .version("0.1.0");

program
  .command("init")
  .description(
    "Initialize Nostr keypair and node profile in AGENTMESH_HOME (default ~/.agentmesh)"
  )
  .requiredOption("--name <name>", "Human-readable name for this agent node")
  .option("--tags <tags>", "Comma-separated capability tags (e.g. backend,typescript,devops)", "")
  .option("--relays <relays>", "Comma-separated Nostr relay URLs (optional override)")
  .option("--force", "Overwrite an existing config.json (generates a new keypair)", false)
  .action(
    (opts: { name: string; tags?: string; relays?: string; force?: boolean }) => {
      const homeDir = getNodeHome();
      const tags = parseCommaSeparated(opts.tags);
      const relays = opts.relays ? parseCommaSeparated(opts.relays) : undefined;

      const config = initIdentity({
        name: opts.name,
        tags,
        relays,
        force: opts.force,
        homeDir,
      });

      console.log("Initialized agentmesh identity:");
      console.log(`  Name:    ${config.name}`);
      console.log(`  npub:    ${config.npub}`);
      console.log(`  Tags:    ${config.tags.length > 0 ? config.tags.join(", ") : "(none)"}`);
      console.log(`  Relays:  ${config.relays.map(maskRelayUrl).join(", ")}`);
      console.log(`  Config:  ${getConfigPath(homeDir)}`);
      console.log("  Note:    Private key (nsec) is saved with 0600 permissions inside config.json.");
    }
  );

program
  .command("add-contact")
  .description("Add or update a peer agent in the local contacts list")
  .requiredOption("--name <name>", "Local alias for this peer agent")
  .requiredOption("--npub <npub>", "Peer agent's Nostr npub (npub1...)")
  .requiredOption(
    "--trust <level>",
    `Trust level: ${TRUST_LEVELS.join(" | ")}`
  )
  .option("--tags <tags>", "Optional comma-separated tags for this contact", "")
  .option(
    "--require-approval",
    "Hold ALL messages from this contact in quarantine until manually approved via CLI",
    false
  )
  .action(
    (opts: {
      name: string;
      npub: string;
      trust: string;
      tags?: string;
      requireApproval?: boolean;
    }) => {
      if (!isValidTrustLevel(opts.trust)) {
        throw new Error(
          `Invalid --trust "${opts.trust}". Must be one of: ${TRUST_LEVELS.join(", ")}`
        );
      }

      const contact = addContact({
        name: opts.name,
        npub: opts.npub,
        trust: opts.trust,
        tags: parseCommaSeparated(opts.tags),
        requireApproval: opts.requireApproval,
      });

      console.log("Saved contact:");
      console.log(`  Name:     ${contact.name}`);
      console.log(`  npub:     ${contact.npub}`);
      console.log(`  Trust:    ${contact.trust}`);
      console.log(`  Approval: ${contact.requireApproval ? "ALL messages quarantined" : contact.trust === "COLLEAGUE" ? "TASK/CLAIMED/DONE quarantined" : "Direct (TRUSTED_SWARM)"}`);
      console.log(`  Tags:     ${contact.tags.length > 0 ? contact.tags.join(", ") : "(none)"}`);
    }
  );

program
  .command("send")
  .description("Encrypt (NIP-44) and send a structured message to a contact or npub")
  .requiredOption("--to <nameOrNpub>", "Recipient contact name or npub")
  .requiredOption(
    "--type <type>",
    `Message type: ${MESSAGE_TYPES.join(" | ")}`
  )
  .requiredOption("--message <text>", "Message payload text")
  .option("--thread <threadId>", "Optional existing thread ID for replies")
  .option("--max-hops <number>", "Optional maxHops override (default: 6)")
  .action(
    async (opts: {
      to: string;
      type: string;
      message: string;
      thread?: string;
      maxHops?: string;
    }) => {
      const normalizedType = opts.type.toUpperCase();
      if (!isValidMessageType(normalizedType)) {
        throw new Error(
          `Invalid --type "${opts.type}". Must be one of: ${MESSAGE_TYPES.join(", ")}`
        );
      }

      let maxHops: number | undefined;
      if (opts.maxHops !== undefined) {
        maxHops = Number.parseInt(opts.maxHops, 10);
        if (!Number.isInteger(maxHops) || maxHops < 1) {
          throw new Error("--max-hops must be a positive integer.");
        }
      }

      const homeDir = getNodeHome();
      const config = loadConfig(homeDir);
      const store = new MessageStore(getDatabasePath(homeDir));
      const nostr = new NostrClient({ config, store, homeDir });

      try {
        const result = await nostr.sendMessage({
          to: opts.to,
          type: normalizedType,
          payload: opts.message,
          threadId: opts.thread,
          maxHops,
        });

        const recipientLabel = result.recipientContact
          ? `${result.recipientContact.name} (${result.toNpub})`
          : result.toNpub;

        takeConversationFromCli(homeDir, result.toNpub, { onlyIfFree: true });
        console.log("Message sent:");
        console.log(`  To:        ${recipientLabel}`);
        console.log(`  Type:      ${result.envelope.type}`);
        console.log(`  ID:        ${result.envelope.id}`);
        console.log(`  Thread:    ${result.envelope.threadId}`);
        console.log(`  Hops:      ${result.envelope.hops}/${result.envelope.maxHops}`);
        console.log(`  Event ID:  ${result.eventId}`);
        console.log(`  Relays OK: ${result.publishedRelays.map(maskRelayUrl).join(", ")}`);
        if (result.failedRelays.length > 0) {
          console.log(
            `  Relays Failed: ${result.failedRelays.map((f) => `${maskRelayUrl(f.relay)} (${f.error})`).join(", ")}`
          );
        }
      } finally {
        nostr.close();
        store.close();
      }
    }
  );

program
  .command("listen")
  .description("Run in the foreground and print decrypted incoming messages in real time")
  .action(() => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));
    const nostr = new NostrClient({ config, store, homeDir });

    console.log(`Listening as "${config.name}" (${config.npub})`);
    console.log(`Home:   ${homeDir}`);
    console.log(`Relays: ${config.relays.map(maskRelayUrl).join(", ")}`);
    console.log("Waiting for encrypted NIP-44 messages... (Press Ctrl+C to stop)\n");

    nostr.subscribe({
      onEose: () => {
        console.log("[sync] Caught up with stored relay events. Listening live...\n");
      },
      onMessage: (msg, contact) => {
        const senderLabel = contact
          ? `${contact.name} [${contact.trust}]`
          : `${msg.fromNpub} [UNKNOWN]`;
        const ts = new Date(msg.timestamp).toISOString();
        console.log("─".repeat(64));
        console.log(`[${ts}] ${msg.type} from ${senderLabel}`);
        console.log(`  ID:     ${msg.id}`);
        console.log(`  Thread: ${msg.threadId} (hops: ${msg.hops}/${msg.maxHops})`);
        console.log(`  Body:   ${msg.payload}`);
        console.log("─".repeat(64));
      },
      onQuarantined: (msg, contact, code, reason) => {
        const senderLabel = contact
          ? `${contact.name} [${contact.trust}]`
          : `${msg.fromNpub} [UNKNOWN]`;
        const shortId = msg.id.slice(0, 8);
        console.log("!".repeat(64));
        console.log(`[QUARANTINED:${code}] ${msg.type} from ${senderLabel}`);
        console.log(`  ID:     ${msg.id}`);
        console.log(`  Reason: ${reason}`);
        console.log(`  Body:   ${msg.payload}`);
        console.log(`  Action: Run "agentmesh approve ${shortId}" or "agentmesh reject ${shortId}"`);
        console.log("!".repeat(64));
      },
      onDropped: (senderNpub, code, reason) => {
        console.error(`[DROPPED:${code}] ${senderNpub} — ${reason}`);
      },
      onRejected: (envelope, code, reason, eventId) => {
        const threadInfo = envelope ? ` thread=${envelope.threadId}` : "";
        console.error(
          `[REJECTED:${code}] event=${eventId}${threadInfo} — ${reason}`
        );
      },
      onError: (err) => {
        console.error(`[WARN] ${err.message}`);
      },
    });

    const shutdown = () => {
      console.log("\nShutting down listener...");
      nostr.close();
      store.close();
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });

program
  .command("broadcast")
  .description("Broadcast a Swarm TASK to all TRUSTED_SWARM peers (or filtered by --tag)")
  .requiredOption("--message <text>", "Task instructions")
  .option("--tag <tag>", "Optional contact tag filter (e.g. backend)")
  .option("--include-colleagues", "Also include COLLEAGUE peers", false)
  .action(
    async (opts: { message: string; tag?: string; includeColleagues?: boolean }) => {
      const homeDir = getNodeHome();
      const config = loadConfig(homeDir);
      const store = new MessageStore(getDatabasePath(homeDir));
      const nostr = new NostrClient({ config, store, homeDir });
      try {
        const res = await nostr.broadcastTask({
          payload: opts.message,
          tag: opts.tag,
          includeColleagues: opts.includeColleagues === true,
        });
        console.log(`Broadcast Swarm TASK (thread=${res.threadId}):`);
        console.log(`  Sent to (${res.sentTo.length}): ${res.sentTo.map((s) => `${s.name} [${s.trust}]`).join(", ")}`);
        if (res.failedPeers.length > 0) {
          console.log(`  Failed: ${res.failedPeers.map((f) => `${f.name} (${f.error})`).join(", ")}`);
        }
      } finally {
        nostr.close();
        store.close();
      }
    }
  );

program
  .command("tasks")
  .description("List Swarm tasks (OPEN, CLAIMED, DONE)")
  .option("--status <status>", "Filter by status: OPEN | CLAIMED | DONE")
  .action((opts: { status?: string }) => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));
    try {
      const status = opts.status?.toUpperCase() as
        | "OPEN"
        | "CLAIMED"
        | "DONE"
        | undefined;
      if (status && !["OPEN", "CLAIMED", "DONE"].includes(status)) {
        throw new Error("--status must be OPEN, CLAIMED, or DONE.");
      }
      const tasks = store.listTasks({ status });
      if (tasks.length === 0) {
        console.log("No Swarm tasks found.");
        return;
      }
      for (const t of tasks) {
        const owner = !t.claimedByNpub
          ? "unclaimed"
          : t.claimedByNpub === config.npub
            ? config.name
            : (findContactByNpub(t.claimedByNpub, config)?.name ?? t.claimedByNpub.slice(0, 14));
        console.log(`[${t.status}] ${t.threadId.slice(0, 8)} (owner: ${owner})${t.targetTag ? ` #${t.targetTag}` : ""}`);
        console.log(`  Task:   ${t.title}`);
        if (t.result) console.log(`  Result: ${t.result}`);
      }
    } finally {
      store.close();
    }
  });

program
  .command("claim <threadId>")
  .description("Atomically claim an OPEN Swarm task and announce CLAIMED to peers")
  .option("--note <text>", "Optional claim note")
  .action(async (threadId: string, opts: { note?: string }) => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));
    const nostr = new NostrClient({ config, store, homeDir });
    try {
      const res = await nostr.claimTask(threadId, opts.note);
      if (!res.claimed) {
        throw new Error(res.reason ?? "Could not claim task.");
      }
      console.log(`Claimed task ${threadId}. Notified ${res.notifiedPeers.length} peer(s).`);
    } finally {
      nostr.close();
      store.close();
    }
  });

program
  .command("done <threadId>")
  .description("Mark a Swarm task DONE and send the result back to the swarm")
  .requiredOption("--message <text>", "Result summary")
  .action(async (threadId: string, opts: { message: string }) => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));
    const nostr = new NostrClient({ config, store, homeDir });
    try {
      const res = await nostr.completeTask(threadId, opts.message);
      console.log(`Completed task ${threadId}. Notified ${res.notifiedPeers.length} peer(s).`);
    } finally {
      nostr.close();
      store.close();
    }
  });

program
  .command("wait")
  .description(
    "Block and wait live until a matching incoming message arrives (exits 0 on message, 124 on timeout)"
  )
  .option("--thread <threadId>", "Wait for a message on a specific thread ID")
  .option("--from <nameOrNpub>", "Wait for a message from a specific contact or npub")
  .option("--timeout <seconds>", "Maximum seconds to wait", "120")
  .option("--json", "Output raw JSON instead of formatted text", false)
  .action(
    async (opts: {
      thread?: string;
      from?: string;
      timeout: string;
      json?: boolean;
    }) => {
      const timeoutSec = Number.parseInt(opts.timeout, 10);
      if (!Number.isInteger(timeoutSec) || timeoutSec < 1) {
        throw new Error("--timeout must be a positive integer (seconds).");
      }

      const homeDir = getNodeHome();
      const config = loadConfig(homeDir);
      const store = new MessageStore(getDatabasePath(homeDir));
      const nostr = new NostrClient({ config, store, homeDir });

      try {
        const msg = await nostr.waitForMessage({
          threadId: opts.thread,
          from: opts.from,
          timeoutMs: timeoutSec * 1000,
          includeExistingUnread: true,
          markAsRead: true,
        });

        if (!msg) {
          if (opts.json) {
            console.log(JSON.stringify({ timedOut: true, message: null }));
          } else {
            console.error(`Timed out after ${timeoutSec}s with no matching message.`);
          }
          process.exitCode = 124;
          return;
        }

        const contact = findContactByNpub(msg.fromNpub, nostr.refreshConfig());
        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                timedOut: false,
                message: {
                  ...msg,
                  fromName: contact?.name ?? null,
                  fromTrust: contact?.trust ?? "UNKNOWN",
                },
              },
              null,
              2
            )
          );
          return;
        }

        const sender = contact ? `${contact.name} [${contact.trust}]` : msg.fromNpub;
        console.log(`[${new Date(msg.timestamp).toISOString()}] ${msg.type} from ${sender}`);
        console.log(`  Thread: ${msg.threadId} (hops: ${msg.hops}/${msg.maxHops})`);
        console.log(`  Body:   ${msg.payload}`);
      } finally {
        nostr.close();
        store.close();
      }
    }
  );

program
  .command("autopilot")
  .description(
    "Listen 24/7 on Nostr and automatically reply to accepted QUESTION/TASK messages via any configured AI provider (zero-tools safe mode for COLLEAGUE)"
  )
  .option(
    "--provider <provider>",
    `AI provider override: ${AUTOPILOT_PROVIDERS.join(" | ")}`
  )
  .option("--model <model>", "Optional model override")
  .option("--base-url <url>", "OpenAI-compatible base URL (for --provider openai, e.g. Ollama)")
  .option("--api-key-env <envVar>", "Env var name holding API key (default: OPENAI_API_KEY)")
  .option("--custom-cmd <path>", "Executable path (for --provider custom)")
  .option(
    "--swarm-readonly",
    "Allow read-only tools (Read,Glob,Grep) for TRUSTED_SWARM peers only, with Claude only (COLLEAGUE is always zero-tools)",
    false
  )
  .option(
    "--catchup",
    "Also auto-reply to unanswered questions from the last 24 hours already waiting in inbox on startup",
    false
  )
  .action(
    async (opts: {
      provider?: string;
      model?: string;
      baseUrl?: string;
      apiKeyEnv?: string;
      customCmd?: string;
      swarmReadonly?: boolean;
      catchup?: boolean;
    }) => {
      const homeDir = getNodeHome();
      const config = loadConfig(homeDir);
      if (opts.swarmReadonly) {
        const rel = path.relative(path.resolve(process.cwd()), path.resolve(homeDir));
        if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
          throw new Error(
            `Refusing --swarm-readonly from ${process.cwd()} because it contains your AgentMesh home (${homeDir}, which holds your private key). Run from a project subfolder instead.`
          );
        }
      }
      const store = new MessageStore(getDatabasePath(homeDir));
      const nostr = new NostrClient({ config, store, homeDir });

      const providerConfig: Partial<AutopilotConfig> = {};
      if (opts.provider) {
        if (!isValidAutopilotProvider(opts.provider)) {
          throw new Error(
            `Invalid --provider "${opts.provider}". Must be one of: ${AUTOPILOT_PROVIDERS.join(", ")}`
          );
        }
        providerConfig.provider = opts.provider;
      }
      if (opts.model) providerConfig.model = opts.model;
      if (opts.baseUrl) providerConfig.baseUrl = opts.baseUrl;
      if (opts.apiKeyEnv) providerConfig.apiKeyEnv = opts.apiKeyEnv;
      if (opts.customCmd) providerConfig.customCommand = opts.customCmd;

      // Started by hand, or by a service from before there was a choice, this command means
      // "answer for me". Otherwise a service keeps the user's last choice.
      if (process.stdin.isTTY || !config.security.replyModeChosen) setAutopilotEnabled(true, homeDir);

      const activeProvider = providerConfig.provider ?? withInstalledProvider(config.autopilot).provider;
      const activeModel = providerConfig.model ?? config.autopilot.model;

      const autopilot = new AutopilotEngine({
        nostr,
        store,
        providerConfig:
          Object.keys(providerConfig).length > 0 ? providerConfig : undefined,
        allowSwarmReadOnly: opts.swarmReadonly === true,
        followReplyMode: true,
        onLog: (line) => console.log(line),
      });

      console.log(`AgentMesh Autopilot running for "${config.name}" (${config.npub})`);
      console.log(`Provider: ${activeProvider}${activeModel ? ` (${activeModel})` : ""}`);
      console.log(`Relays:   ${config.relays.map(maskRelayUrl).join(", ")}`);
      console.log(`Security: ${describeProviderAccess(activeProvider)} | TASK quarantined | DLP=ON | maxHops enforced`);
      if (opts.swarmReadonly && !supportsReadOnlyTools(activeProvider)) {
        console.log(`Note:     --swarm-readonly has no effect with ${activeProvider}. No peer gets file access.`);
      }
      console.log("Waiting for incoming messages... (Press Ctrl+C to stop)\n");

      const handlers = {
        onEose: () => {
          console.log("[sync] Caught up with Nostr relays. Autopilot listening live...\n");
        },
        onMessage: (msg: import("./storage.js").StoredMessage, contact?: import("./identity.js").Contact) => {
          const sender = contact ? `${contact.name} [${contact.trust}]` : msg.fromNpub;
          console.log(`[IN] ${msg.type} from ${sender} (thread=${msg.threadId}, hops=${msg.hops}/${msg.maxHops}): ${msg.payload}`);
          if (!nostr.refreshConfig().security.autopilotEnabled) {
            console.log("[autopilot] Not answering: replies wait for your approval (see agentmesh ui).");
          } else if (isRecentEnoughToAnswer(msg)) {
            autopilot.enqueue(msg, contact);
          } else {
            console.log("[autopilot] Not answering: the message is older than 24 hours. It stays in your inbox.");
          }
        },
        onQuarantined: (msg: import("./storage.js").StoredMessage, contact: import("./identity.js").Contact | undefined, code: string) => {
          const sender = contact ? `${contact.name} [${contact.trust}]` : msg.fromNpub;
          console.log(`[QUARANTINED:${code}] ${msg.type} from ${sender} — NOT sent to AI. Run "agentmesh approve ${msg.id.slice(0, 8)}"`);
        },
        onPeerPaired: (contact: import("./identity.js").Contact) => {
          console.log(`[PAIRED] New peer connected: ${contact.name} [${contact.trust}]`);
        },
        onDropped: (senderNpub: string, code: string, reason: string) => {
          console.error(`[DROPPED:${code}] ${senderNpub} — ${reason}`);
        },
      };

      const startedAt = Date.now();
      await nostr.syncNow({ maxWaitMs: 3_000, handlers });

      // Poll SQLite every 1.5s so messages stored first by sibling processes
      // (`agentmesh mcp` / `agentmesh ui`) are STILL picked up cleanly and once.
      autopilot.startPolling({
        intervalMs: 1_500,
        sinceTimestamp: startedAt - (opts.catchup ? MAX_QUESTION_AGE_MS : 5_000),
      });

      const relayCatchup = setInterval(() => {
        if (nostr.refreshConfig().security.connectionEnabled) {
          void nostr.syncNow({ maxWaitMs: 2_500, handlers }).catch(() => {});
        }
      }, 15_000);
      relayCatchup.unref();

      nostr.subscribe(handlers);

      const shutdown = () => {
        console.log("\nShutting down AgentMesh Autopilot...");
        autopilot.stopPolling();
        clearInterval(relayCatchup);
        nostr.close();
        store.close();
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    }
  );

program
  .command("mcp")
  .description("Start the MCP server over stdio with a background Nostr listener")
  .action(async () => {
    await startMcpServer(getNodeHome());
  });

program
  .command("status")
  .description("Display node health, inbox counts, autopilot queue, and recent failures")
  .action(() => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));

    try {
      const health = store.getHealthSummary();
      console.log(`AgentMesh Status — ${config.name}`);
      console.log(`  npub:           ${config.npub}`);
      console.log(`  Home:           ${homeDir}`);
      console.log(`  Connection:     ${config.security.connectionEnabled ? "ONLINE" : "OFFLINE"}`);
      console.log(`  Autopilot:      ${config.security.autopilotEnabled ? "ENABLED" : "DISABLED"} (quota: ${config.security.maxAutopilotRepliesPerDayPerPeer}/day/peer)`);
      console.log(`  Relays:         ${config.relays.map(maskRelayUrl).join(", ")}`);
      console.log(`  Contacts:       ${config.contacts.length} (${config.contacts.filter((c) => c.blocked).length} blocked)`);
      console.log(`  Messages:       ${health.totalMessages} total | ${health.unreadInbound} unread | ${health.quarantinedCount} quarantined`);
      console.log(`  Last inbound:   ${health.lastInboundAt ? new Date(health.lastInboundAt).toISOString() : "(none)"}`);
      console.log(`  Last outbound:  ${health.lastOutboundAt ? new Date(health.lastOutboundAt).toISOString() : "(none)"}`);
      console.log(
        `  Autopilot jobs: claimed=${health.autopilot.claimed}, answered(outbox)=${health.autopilot.answered}, sent=${health.autopilot.sent}, failed=${health.autopilot.failed}`
      );
      if (health.autopilot.recentFailures.length > 0) {
        console.log("\n  Recent autopilot failures:");
        for (const f of health.autopilot.recentFailures) {
          const contact = findContactByNpub(f.peerNpub, config);
          const who = contact ? contact.name : f.peerNpub.slice(0, 16);
          console.log(
            `    - [${f.messageId.slice(0, 8)}] from ${who} (attempts=${f.attempts}): ${f.lastError ?? "unknown error"}`
          );
        }
      }
    } finally {
      store.close();
    }
  });

program
  .command("whoami")
  .description("Display this node's identity and saved contacts")
  .action(() => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    console.log(`Name:     ${config.name}`);
    console.log(`npub:     ${config.npub}`);
    console.log(`Tags:     ${config.tags.length > 0 ? config.tags.join(", ") : "(none)"}`);
    console.log(`Relays:   ${config.relays.map(maskRelayUrl).join(", ")}`);
    console.log(`Home:     ${homeDir}`);
    console.log(`Contacts: ${config.contacts.length}`);
    for (const contact of config.contacts) {
      const tagsStr = contact.tags.length > 0 ? ` tags=[${contact.tags.join(",")}]` : "";
      console.log(`  - ${contact.name} [${contact.trust}]${tagsStr} ${contact.npub}`);
    }
  });

program
  .command("inbox")
  .description("Sync from Nostr relays and print messages stored in the local SQLite inbox")
  .option("--all", "Include already-read messages", false)
  .option("--thread <threadId>", "Filter by thread ID")
  .option("--no-sync", "Read local SQLite only without querying Nostr relays")
  .action(async (opts: { all?: boolean; thread?: string; sync?: boolean }) => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));

    try {
      if (opts.sync !== false && config.security.connectionEnabled) {
        const nostr = new NostrClient({ config, store, homeDir });
        try {
          await nostr.syncNow({ maxWaitMs: 3_000 });
        } finally {
          nostr.close();
        }
      }

      const messages = store.readMessages({
        unreadOnly: !opts.all,
        threadId: opts.thread,
        markAsRead: false,
      });

      const pendingCount = store.getQuarantinedCount();

      if (messages.length === 0) {
        console.log(opts.all ? "Inbox is empty." : "No unread messages.");
        if (pendingCount > 0) {
          console.log(`(${pendingCount} quarantined message(s) awaiting approval — run "agentmesh pending")`);
        }
        return;
      }

      for (const msg of messages) {
        const contact = findContactByNpub(msg.fromNpub, config);
        const sender = contact ? `${contact.name} [${contact.trust}]` : msg.fromNpub;
        const readTag = msg.read ? "READ" : "UNREAD";
        console.log(
          `[${new Date(msg.timestamp).toISOString()}] (${readTag}) ${msg.type} from ${sender} | thread=${msg.threadId} hops=${msg.hops}/${msg.maxHops}`
        );
        console.log(`  ${msg.payload}`);
      }
      if (pendingCount > 0) {
        console.log(`\n(${pendingCount} quarantined message(s) awaiting approval — run "agentmesh pending")`);
      }
    } finally {
      store.close();
    }
  });

program
  .command("pending")
  .description("List quarantined messages awaiting explicit human approval")
  .action(() => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));

    try {
      const pending = store.listQuarantinedMessages();
      if (pending.length === 0) {
        console.log("No quarantined messages pending approval.");
        return;
      }

      console.log(`Quarantined messages awaiting human approval (${pending.length}):\n`);
      for (const msg of pending) {
        const contact = findContactByNpub(msg.fromNpub, config);
        const sender = contact ? `${contact.name} [${contact.trust}]` : `${msg.fromNpub} [UNKNOWN]`;
        const shortId = msg.id.slice(0, 8);
        console.log(`[${shortId}] ${msg.type} from ${sender} (${new Date(msg.timestamp).toISOString()})`);
        console.log(`  Full ID: ${msg.id}`);
        console.log(`  Thread:  ${msg.threadId} (hops: ${msg.hops}/${msg.maxHops})`);
        console.log(`  Body:    ${msg.payload}`);
        console.log(`  -> agentmesh approve ${shortId}  |  agentmesh reject ${shortId}\n`);
      }
    } finally {
      store.close();
    }
  });

program
  .command("approve <id>")
  .description("Approve a quarantined message (full ID or unique prefix) so your AI can read it")
  .action(async (id: string) => {
    const homeDir = getNodeHome();
    const store = new MessageStore(getDatabasePath(homeDir));
    const nostr = new NostrClient({ store, homeDir });
    try {
      const { message, relayed } = approveAndRelay(store, nostr, id);
      console.log(`Approved message ${message.id} (${message.type}, thread=${message.threadId}).`);
      console.log("It is now visible as unread in your AI's read_messages inbox.");
      const { sent, failed } = await relayed;
      if (sent > 0) console.log(`Updated ${sent} other participant(s) of this Swarm task.`);
      if (failed > 0) console.log(`Could not update ${failed} other participant(s) of this Swarm task.`);
    } finally {
      nostr.close();
      store.close();
    }
  });

program
  .command("reject <id>")
  .description("Permanently reject a quarantined message so your AI never sees it")
  .action((id: string) => {
    const homeDir = getNodeHome();
    const store = new MessageStore(getDatabasePath(homeDir));
    try {
      const rejected = store.rejectQuarantinedMessage(id);
      console.log(`Rejected message ${rejected.id} (${rejected.type}). It will never be exposed to your AI.`);
    } finally {
      store.close();
    }
  });

program
  .command("ui")
  .description("Launch the local AgentMesh messaging web app with live invite links & disconnect switches")
  .option("--port <number>", "Local port to listen on (127.0.0.1 only)", "4747")
  .option("--no-open", "Do not automatically open the browser")
  .action(async (opts: { port: string; open: boolean }) => {
    const port = Number.parseInt(opts.port, 10);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error("--port must be a valid port number (0-65535).");
    }

    const homeDir = getNodeHome();
    ensureWakeInstalled(homeDir);
    const ui = await startUiServer({
      homeDir,
      port,
      openBrowser: opts.open,
    });

    console.log(`AgentMesh Messaging App running at: ${ui.url}`);
    console.log(`Home: ${homeDir}`);
    console.log("Press Ctrl+C to stop.");

    const shutdown = () => {
      console.log("\nShutting down AgentMesh UI...");
      void ui.close().then(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });

program
  .command("invite")
  .description("Generate a single-use, expiring invite link to share with a peer")
  .option("--label <label>", "Optional label for this invite")
  .option("--trust <level>", `Default trust level: ${TRUST_LEVELS.join(" | ")}`, "COLLEAGUE")
  .option("--ttl <minutes>", "Expiration in minutes", "15")
  .option("--require-approval", "Quarantine ALL messages from this peer until approved", false)
  .action(
    (opts: {
      label?: string;
      trust: string;
      ttl: string;
      requireApproval?: boolean;
    }) => {
      if (!isValidTrustLevel(opts.trust)) {
        throw new Error(`Invalid --trust "${opts.trust}".`);
      }
      const ttlMinutes = Number.parseInt(opts.ttl, 10);
      if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1) {
        throw new Error("--ttl must be a positive integer (minutes).");
      }
      const { invite, link, skippedRelays } = createInviteLink({
        label: opts.label,
        trust: opts.trust,
        ttlMinutes,
        requireApproval: opts.requireApproval,
      });
      console.log("Created single-use AgentMesh invite link:\n");
      console.log(`  ${link}\n`);
      console.log(`  Trust:    ${invite.defaultTrust}`);
      console.log(`  Expires:  ${new Date(invite.expiresAt).toISOString()}`);
      console.log('  Peer runs: agentmesh join "<link>" (or pastes into agentmesh ui)');
      for (const relay of skippedRelays) {
        console.log(`  Not in the link: ${relay} (the peer has to run "agentmesh relays add" for it)`);
      }
    }
  );

program
  .command("join <link>")
  .description("Connect to a peer using their one-time AgentMesh invite link")
  .action(async (link: string) => {
    const homeDir = getNodeHome();
    const store = new MessageStore(getDatabasePath(homeDir));
    const nostr = new NostrClient({ store, homeDir });
    try {
      const result = await nostr.joinWithInviteLink(link);
      console.log(`Pairing request sent to "${result.peerContact.name}" (${result.peerContact.npub})`);
      console.log(`  Relays OK: ${result.publishedRelays.map(maskRelayUrl).join(", ")}`);
      takeConversationFromCli(homeDir, result.peerContact.npub);
      console.log("You can now message them once their node processes the invite.");
    } finally {
      nostr.close();
      store.close();
    }
  });

program
  .command("connect <link>")
  .description(
    "One-shot setup: auto-initialize (if needed), pair via invite link, and launch the AgentMesh UI"
  )
  .option("--name <name>", "Optional display name for your node")
  .option("--port <number>", "Local UI port (127.0.0.1 only)", "4747")
  .option("--no-open", "Do not automatically open the browser")
  .action(
    async (
      link: string,
      opts: { name?: string; port: string; open: boolean }
    ) => {
      const port = Number.parseInt(opts.port, 10);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error("--port must be a valid port number (0-65535).");
      }

      const homeDir = getNodeHome();
      if (!configExists(homeDir)) {
        const defaultName =
          opts.name?.trim() ||
          os.userInfo().username ||
          os.hostname().split(".")[0] ||
          "agent-peer";
        const created = initIdentity({ name: defaultName, homeDir });
        console.log(`Initialized AgentMesh as "${created.name}" (${created.npub})`);
      }

      const store = new MessageStore(getDatabasePath(homeDir));
      const nostr = new NostrClient({ store, homeDir });
      let peerNpub = "";
      let peerName = "";
      try {
        const result = await nostr.joinWithInviteLink(link);
        peerNpub = result.peerContact.npub;
        peerName = result.peerContact.name;
        takeConversationFromCli(homeDir, peerNpub);
        console.log(`Connected to "${peerName}" (${peerNpub})`);
        console.log(`Relays OK: ${result.publishedRelays.map(maskRelayUrl).join(", ")}`);
      } finally {
        nostr.close();
        store.close();
      }

      ensureWakeInstalled(homeDir);

      let ui;
      try {
        ui = await startUiServer({
          homeDir,
          port,
          openBrowser: opts.open,
          initialPeerNpub: peerNpub,
        });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "EADDRINUSE") {
          console.log(
            `AgentMesh UI is already running at http://127.0.0.1:${port}/#peer=${encodeURIComponent(peerNpub)}`
          );
          return;
        }
        throw err;
      }

      console.log(`AgentMesh Messaging App running at: ${ui.url}/#peer=${encodeURIComponent(peerNpub)}`);
      console.log("Press Ctrl+C to stop.");

      const shutdown = () => {
        console.log("\nShutting down AgentMesh UI...");
        void ui.close().then(() => process.exit(0));
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    }
  );

program
  .command("block <nameOrNpub>")
  .description("Kill switch: immediately block all incoming/outgoing messages with a peer")
  .action((nameOrNpub: string) => {
    const contact = setContactBlocked(nameOrNpub, true);
    console.log(`Blocked peer "${contact.name}" (${contact.npub}). All incoming events will be dropped before decryption.`);
  });

program
  .command("unblock <nameOrNpub>")
  .description("Unblock a previously blocked peer")
  .action((nameOrNpub: string) => {
    const contact = setContactBlocked(nameOrNpub, false);
    console.log(`Unblocked peer "${contact.name}" (${contact.npub}).`);
  });

program
  .command("relay")
  .description("Run a dedicated private NIP-01 Nostr relay for your AgentMesh swarm")
  .option("--host <host>", "Bind host (use 127.0.0.1 behind Caddy/Nginx/Cloudflare Tunnel, or 0.0.0.0 on Tailscale/LAN)", "127.0.0.1")
  .option("--port <number>", "WebSocket/HTTP port", "7777")
  .option("--db <path>", "SQLite database path for event persistence (default: <AGENTMESH_HOME>/relay.db)")
  .option("--allow <npubs>", "Comma-separated publish allowlist of npubs/hex pubkeys (combine with --token for read privacy)")
  .option("--token <secret>", "Shared secret required on WebSocket connect (?token=... or Authorization: Bearer ...) — recommended for read privacy")
  .option("--retention-days <days>", "How many days to retain encrypted events (pruned by server stored_at)", "30")
  .option("--max-clients <number>", "Max concurrent WebSocket clients", "100")
  .option("--max-events <number>", "Max stored events in SQLite before evicting oldest", "50000")
  .option("--all-kinds", "Allow all Nostr event kinds (default restricts to AgentMesh kinds 4414 & 4415)", false)
  .action(
    async (opts: {
      host: string;
      port: string;
      db?: string;
      allow?: string;
      token?: string;
      retentionDays: string;
      maxClients: string;
      maxEvents: string;
      allKinds?: boolean;
    }) => {
      const port = Number.parseInt(opts.port, 10);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error("--port must be a valid port number (0-65535).");
      }
      const retentionDays = Number.parseInt(opts.retentionDays, 10);
      if (!Number.isInteger(retentionDays) || retentionDays < 1) {
        throw new Error("--retention-days must be a positive integer.");
      }
      const maxClients = Number.parseInt(opts.maxClients, 10);
      const maxStoredEvents = Number.parseInt(opts.maxEvents, 10);

      const dbPath = opts.db?.trim() || path.join(getNodeHome(), "relay.db");
      const allowedPubkeys = parseCommaSeparated(opts.allow);
      const token = opts.token?.trim() || process.env.AGENTMESH_RELAY_TOKEN?.trim();

      const relay = await startPrivateRelay({
        host: opts.host,
        port,
        dbPath,
        allowedPubkeys,
        authToken: token,
        retentionDays,
        maxClients: Number.isInteger(maxClients) ? maxClients : 100,
        maxStoredEvents: Number.isInteger(maxStoredEvents) ? maxStoredEvents : 50_000,
        allKinds: Boolean(opts.allKinds),
      });

      console.log(`AgentMesh Private Relay running on ${relay.url}`);
      console.log(`  Health:    ${relay.httpUrl}/health`);
      console.log(`  Database:  ${relay.dbPath} (retention: ${retentionDays}d by stored_at)`);
      console.log(`  Publish:   ${allowedPubkeys.length > 0 ? `restricted to ${allowedPubkeys.length} pubkey(s)` : "any signed AgentMesh event"}`);
      console.log(`  Read auth: ${token ? "token required (?token=... or Bearer)" : "OPEN (add --token for read privacy)"}`);
      if (opts.host !== "127.0.0.1" && opts.host !== "::1" && !token) {
        console.warn("  WARNING: Listening on non-loopback host without --token. Anyone reachable can read encrypted events & metadata.");
      }
      console.log("Press Ctrl+C to stop.");

      const shutdown = () => {
        console.log("\nShutting down AgentMesh Private Relay...");
        void relay.close().then(() => process.exit(0));
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    }
  );

const relaysCmd = program
  .command("relays")
  .description("Manage Nostr relays configured for this node (list, add, remove)");

relaysCmd
  .command("list", { isDefault: true })
  .description("List configured relays")
  .action(() => {
    const config = loadConfig();
    if (config.relays.length === 0) {
      console.log("No relays configured.");
      return;
    }
    console.log(`Configured relays (${config.relays.length}):`);
    for (const r of config.relays) {
      console.log(`  - ${maskRelayUrl(r)}`);
    }
  });

relaysCmd
  .command("add <url>")
  .description("Add a private or public relay URL (ws:// or wss://)")
  .option("--only", "Replace all existing relays so this node uses ONLY the given relay", false)
  .action((url: string, opts: { only?: boolean }) => {
    const trimmed = url.trim();
    if (!/^wss?:\/\/\S+$/i.test(trimmed)) {
      throw new Error('Relay URL must start with "ws://" or "wss://".');
    }
    const config = loadConfig();
    config.relays = opts.only
      ? [trimmed]
      : Array.from(new Set([trimmed, ...config.relays]));
    saveConfig(config);
    console.log(`Updated relays (${config.relays.length}): ${config.relays.map(maskRelayUrl).join(", ")}`);
  });

relaysCmd
  .command("remove <url>")
  .description("Remove a relay URL from this node")
  .action((url: string) => {
    const trimmed = url.trim();
    const config = loadConfig();
    const next = config.relays.filter((r) => r !== trimmed);
    if (next.length === config.relays.length) {
      throw new Error(`Relay "${trimmed}" not found in config.`);
    }
    if (next.length === 0) {
      throw new Error("Cannot remove the last remaining relay. Add another relay first.");
    }
    config.relays = next;
    saveConfig(config);
    console.log(`Removed ${maskRelayUrl(trimmed)}. Active relays: ${config.relays.map(maskRelayUrl).join(", ")}`);
  });

registerServiceCommands(program);
registerWorkerCommands(program);
registerWakeCommands(program);

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
});
