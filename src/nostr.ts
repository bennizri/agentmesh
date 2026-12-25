import WebSocket from "ws";
import { finalizeEvent, verifyEvent, type Event } from "nostr-tools/pure";
import * as nip19 from "nostr-tools/nip19";
import * as nip44 from "nostr-tools/nip44";
import {
  SimplePool,
  useWebSocketImplementation,
  type SubCloser,
} from "nostr-tools/pool";
import {
  findContactByNpub,
  getKeypair,
  getNodeHome,
  loadConfig,
  resolveRecipient,
  type Contact,
  type Keypair,
  type NodeConfig,
} from "./identity.js";
import {
  createEnvelope,
  parseAndValidateEnvelope,
  type MessageEnvelope,
  type MessageType,
} from "./protocol.js";
import {
  evaluateInboundPolicy,
  evaluateSenderAccess,
  PeerRateLimiter,
  scanForSecrets,
} from "./security.js";
import { MessageStore, type StoredMessage } from "./storage.js";

/**
 * Wrap `ws` with a default 'error' listener so Node.js never crashes with an
 * unhandled EventEmitter error if nostr-tools times out and closes a CONNECTING
 * socket for an unreachable relay.
 */
class SafeWebSocket extends WebSocket {
  constructor(
    address: string | URL,
    protocols?: string | string[],
    options?: WebSocket.ClientOptions
  ) {
    super(address, protocols, options);
    this.on("error", () => {
      // Handled via nostr-tools' own onerror / timeout promises
    });
  }
}

// Ensure WebSocket is available to nostr-tools in Node.js environments
useWebSocketImplementation(SafeWebSocket);

/**
 * Regular Nostr event kind (1000 <= kind < 10000) stored by relays and
 * dedicated to NIP-44 encrypted AgentMesh envelopes.
 */
export const AGENT_MESSAGE_KIND = 4414;

export interface SendMessageParams {
  to: string;
  type: MessageType;
  payload: string;
  threadId?: string;
  maxHops?: number;
  publishTimeoutMs?: number;
}

export interface SendMessageResult {
  envelope: MessageEnvelope;
  eventId: string;
  toNpub: string;
  recipientContact?: Contact;
  publishedRelays: string[];
  failedRelays: Array<{ relay: string; error: string }>;
}

export interface SubscribeHandlers {
  onMessage?: (message: StoredMessage, senderContact?: Contact) => void;
  onQuarantined?: (
    message: StoredMessage,
    senderContact: Contact | undefined,
    code: string,
    reason: string
  ) => void;
  onDropped?: (
    senderNpub: string,
    code: "UNKNOWN_SENDER" | "CONTACT_BLOCKED" | "RATE_LIMITED",
    reason: string,
    eventId: string
  ) => void;
  onRejected?: (
    envelope: MessageEnvelope | undefined,
    code: string,
    reason: string,
    eventId: string
  ) => void;
  onError?: (error: Error, eventId?: string) => void;
  onEose?: () => void;
  sinceSeconds?: number;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out after ${timeoutMs}ms (${label})`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export class NostrClient {
  private readonly homeDir: string;
  private config: NodeConfig;
  private readonly keypair: Keypair;
  private readonly store: MessageStore;
  private readonly pool: SimplePool;
  private readonly rateLimiter: PeerRateLimiter;
  private activeSub: SubCloser | null = null;

  constructor(options: {
    config?: NodeConfig;
    store: MessageStore;
    homeDir?: string;
  }) {
    this.homeDir = options.homeDir ?? getNodeHome();
    this.config = options.config ?? loadConfig(this.homeDir);
    this.keypair = getKeypair(this.config);
    this.store = options.store;
    this.rateLimiter = new PeerRateLimiter(60_000);
    this.pool = new SimplePool({
      enablePing: true,
      enableReconnect: true,
    });
  }

  /**
   * Reload config from disk so newly added contacts or relay updates take effect
   * without restarting long-running processes (like MCP server or listener).
   */
  refreshConfig(): NodeConfig {
    try {
      this.config = loadConfig(this.homeDir);
    } catch {
      // Keep last valid in-memory config if a transient read error occurs
    }
    return this.config;
  }

  getConfig(): NodeConfig {
    return this.config;
  }

  getKeypair(): Keypair {
    return this.keypair;
  }

  async sendMessage(params: SendMessageParams): Promise<SendMessageResult> {
    const config = this.refreshConfig();
    if (config.relays.length === 0) {
      throw new Error("No Nostr relays configured in config.json.");
    }

    const recipient = resolveRecipient(params.to, config);

    if (recipient.contact?.blocked) {
      throw new Error(
        `Refusing to send to blocked contact "${recipient.contact.name}". Unblock first if intended.`
      );
    }

    if (config.security.enableOutboundDlp) {
      const scan = scanForSecrets(params.payload);
      if (scan.blocked) {
        const rules = scan.findings.map((f) => f.rule).join(", ");
        throw new Error(
          `Outbound DLP blocked message containing potential secret(s): [${rules}]. Remove sensitive credentials before sending.`
        );
      }
    }

    const { hops, maxHops: threadMaxHops } = this.store.getNextHopsForThread(
      params.threadId,
      params.maxHops
    );
    const effectiveMaxHops =
      params.maxHops !== undefined
        ? Math.min(params.maxHops, threadMaxHops)
        : threadMaxHops;

    const envelope = createEnvelope({
      from: this.keypair.npub,
      type: params.type,
      payload: params.payload,
      threadId: params.threadId,
      hops,
      maxHops: effectiveMaxHops,
    });

    const conversationKey = nip44.v2.utils.getConversationKey(
      this.keypair.secretKey,
      recipient.pubkeyHex
    );
    const ciphertext = nip44.v2.encrypt(
      JSON.stringify(envelope),
      conversationKey
    );

    const event = finalizeEvent(
      {
        kind: AGENT_MESSAGE_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ["p", recipient.pubkeyHex],
          ["t", "agentmesh"],
        ],
        content: ciphertext,
      },
      this.keypair.secretKey
    );

    const timeoutMs = params.publishTimeoutMs ?? 10_000;
    const rawPromises = this.pool.publish(config.relays, event);

    const settled = await Promise.allSettled(
      rawPromises.map((p, idx) => {
        const relayUrl = config.relays[idx] ?? `relay-${idx}`;
        return withTimeout(p, timeoutMs, relayUrl).then(() => relayUrl);
      })
    );

    const publishedRelays: string[] = [];
    const failedRelays: Array<{ relay: string; error: string }> = [];

    settled.forEach((outcome, idx) => {
      const relayUrl = config.relays[idx] ?? `relay-${idx}`;
      if (outcome.status === "fulfilled") {
        publishedRelays.push(relayUrl);
      } else {
        failedRelays.push({
          relay: relayUrl,
          error:
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason),
        });
      }
    });

    if (publishedRelays.length === 0) {
      const details = failedRelays
        .map((f) => `${f.relay}: ${f.error}`)
        .join("; ");
      throw new Error(`Failed to publish message to any relay (${details})`);
    }

    this.store.saveMessage({
      envelope,
      nostrEventId: event.id,
      direction: "outbound",
      toNpub: recipient.npub,
      status: "accepted",
      read: true,
    });

    return {
      envelope,
      eventId: event.id,
      toNpub: recipient.npub,
      recipientContact: recipient.contact,
      publishedRelays,
      failedRelays,
    };
  }

  subscribe(handlers: SubscribeHandlers = {}): SubCloser {
    const config = this.refreshConfig();
    if (config.relays.length === 0) {
      throw new Error("No Nostr relays configured in config.json.");
    }

    if (this.activeSub) {
      this.activeSub.close("replacing subscription");
      this.activeSub = null;
    }

    const lastInboundMs = this.store.getLastInboundTimestamp();
    const defaultSince = lastInboundMs
      ? Math.max(0, Math.floor(lastInboundMs / 1000) - 300)
      : Math.floor(Date.now() / 1000) - 86_400;
    const since = handlers.sinceSeconds ?? defaultSince;

    const sub = this.pool.subscribeMany(
      config.relays,
      {
        kinds: [AGENT_MESSAGE_KIND],
        "#p": [this.keypair.pubkeyHex],
        since,
      },
      {
        onevent: (event: Event) => {
          this.handleIncomingEvent(event, handlers);
        },
        oneose: () => {
          handlers.onEose?.();
        },
      }
    );

    this.activeSub = sub;
    return sub;
  }

  /**
   * Process a single incoming Nostr event: verify signature, decrypt NIP-44,
   * validate envelope & maxHops, and persist to SQLite.
   */
  handleIncomingEvent(event: Event, handlers: SubscribeHandlers = {}): void {
    try {
      // Fast deduplication across multiple relays and our own outbound events
      if (this.store.hasEvent(event.id)) {
        return;
      }

      if (!verifyEvent(event)) {
        handlers.onError?.(
          new Error(`Rejected event ${event.id} with invalid signature`),
          event.id
        );
        return;
      }

      const senderNpub = nip19.npubEncode(event.pubkey);
      const latestConfig = this.refreshConfig();
      const senderContact = findContactByNpub(senderNpub, latestConfig);

      // Layer 1: Network-edge strict allowlist & blocklist BEFORE decrypting
      const access = evaluateSenderAccess(
        senderNpub,
        senderContact,
        latestConfig.security
      );
      if (access.action === "drop") {
        handlers.onDropped?.(senderNpub, access.code, access.reason, event.id);
        return;
      }

      // Layer 2: Per-peer rate limit BEFORE decrypting
      const rate = this.rateLimiter.checkAndRecord(
        senderNpub,
        latestConfig.security.maxMessagesPerMinutePerPeer
      );
      if (!rate.allowed) {
        handlers.onDropped?.(
          senderNpub,
          "RATE_LIMITED",
          `Rate limit exceeded for ${senderContact?.name ?? senderNpub} (${rate.limit}/min).`,
          event.id
        );
        return;
      }

      // Layer 3: NIP-44 Decryption
      const conversationKey = nip44.v2.utils.getConversationKey(
        this.keypair.secretKey,
        event.pubkey
      );

      let plaintext: string;
      try {
        plaintext = nip44.v2.decrypt(event.content, conversationKey);
      } catch (err) {
        handlers.onError?.(
          new Error(
            `Failed to decrypt event ${event.id} from ${senderNpub}: ${err instanceof Error ? err.message : String(err)}`
          ),
          event.id
        );
        return;
      }

      // Layer 4: Strict Envelope schema, sender match & maxHops loop protection
      const validation = parseAndValidateEnvelope(plaintext, senderNpub);

      if (!validation.ok) {
        if (validation.code === "MAX_HOPS_EXCEEDED" && validation.envelope) {
          // Record rejected message as read so it cannot trigger automated agent loops
          this.store.saveMessage({
            envelope: validation.envelope,
            nostrEventId: event.id,
            direction: "inbound",
            toNpub: this.keypair.npub,
            status: "rejected_max_hops",
            read: true,
          });
        }
        handlers.onRejected?.(
          validation.envelope,
          validation.code,
          validation.reason,
          event.id
        );
        return;
      }

      // Layer 5: Trust-level capability & Quarantine gate
      const policy = evaluateInboundPolicy(
        validation.envelope,
        senderContact,
        latestConfig.security
      );

      if (policy.action === "quarantine") {
        const { inserted, message } = this.store.saveMessage({
          envelope: validation.envelope,
          nostrEventId: event.id,
          direction: "inbound",
          toNpub: this.keypair.npub,
          status: "quarantined",
          read: true,
        });
        if (inserted) {
          handlers.onQuarantined?.(
            message,
            senderContact,
            policy.code,
            policy.reason
          );
        }
        return;
      }

      const { inserted, message } = this.store.saveMessage({
        envelope: validation.envelope,
        nostrEventId: event.id,
        direction: "inbound",
        toNpub: this.keypair.npub,
        status: "accepted",
        read: false,
      });

      if (inserted) {
        handlers.onMessage?.(message, senderContact);
      }
    } catch (err) {
      handlers.onError?.(
        err instanceof Error ? err : new Error(String(err)),
        event.id
      );
    }
  }

  close(): void {
    if (this.activeSub) {
      this.activeSub.close("client shutdown");
      this.activeSub = null;
    }
    this.pool.close(this.config.relays);
    this.pool.destroy();
  }
}
