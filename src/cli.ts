#!/usr/bin/env node
import { Command } from "commander";
import {
  addContact,
  findContactByNpub,
  getConfigPath,
  getDatabasePath,
  getNodeHome,
  initIdentity,
  isValidTrustLevel,
  loadConfig,
  parseCommaSeparated,
  TRUST_LEVELS,
} from "./identity.js";
import { startMcpServer } from "./mcp-server.js";
import { NostrClient } from "./nostr.js";
import {
  isValidMessageType,
  MESSAGE_TYPES,
} from "./protocol.js";
import { MessageStore } from "./storage.js";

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
      console.log(`  Relays:  ${config.relays.join(", ")}`);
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
  .action(
    (opts: { name: string; npub: string; trust: string; tags?: string }) => {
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
      });

      console.log("Saved contact:");
      console.log(`  Name:   ${contact.name}`);
      console.log(`  npub:   ${contact.npub}`);
      console.log(`  Trust:  ${contact.trust}`);
      console.log(`  Tags:   ${contact.tags.length > 0 ? contact.tags.join(", ") : "(none)"}`);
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

        console.log("Message sent:");
        console.log(`  To:        ${recipientLabel}`);
        console.log(`  Type:      ${result.envelope.type}`);
        console.log(`  ID:        ${result.envelope.id}`);
        console.log(`  Thread:    ${result.envelope.threadId}`);
        console.log(`  Hops:      ${result.envelope.hops}/${result.envelope.maxHops}`);
        console.log(`  Event ID:  ${result.eventId}`);
        console.log(`  Relays OK: ${result.publishedRelays.join(", ")}`);
        if (result.failedRelays.length > 0) {
          console.log(
            `  Relays Failed: ${result.failedRelays.map((f) => `${f.relay} (${f.error})`).join(", ")}`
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
    console.log(`Relays: ${config.relays.join(", ")}`);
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
  .command("mcp")
  .description("Start the MCP server over stdio with a background Nostr listener")
  .action(async () => {
    await startMcpServer(getNodeHome());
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
    console.log(`Relays:   ${config.relays.join(", ")}`);
    console.log(`Home:     ${homeDir}`);
    console.log(`Contacts: ${config.contacts.length}`);
    for (const contact of config.contacts) {
      const tagsStr = contact.tags.length > 0 ? ` tags=[${contact.tags.join(",")}]` : "";
      console.log(`  - ${contact.name} [${contact.trust}]${tagsStr} ${contact.npub}`);
    }
  });

program
  .command("inbox")
  .description("Print messages stored in the local SQLite inbox")
  .option("--all", "Include already-read messages", false)
  .option("--thread <threadId>", "Filter by thread ID")
  .action((opts: { all?: boolean; thread?: string }) => {
    const homeDir = getNodeHome();
    const config = loadConfig(homeDir);
    const store = new MessageStore(getDatabasePath(homeDir));

    try {
      const messages = store.readMessages({
        unreadOnly: !opts.all,
        threadId: opts.thread,
        markAsRead: false,
      });

      if (messages.length === 0) {
        console.log(opts.all ? "Inbox is empty." : "No unread messages.");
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
    } finally {
      store.close();
    }
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
});
