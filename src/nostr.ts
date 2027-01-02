import crypto from "node:crypto";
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
  addContact,
  decodeNpub,
  findContactByNpub,
  getKeypair,
  getNodeHome,
  loadConfig,
  resolveRecipient,
  saveConfig,
  type Contact,
  type Keypair,
  type NodeConfig,
  type PendingInvite,
} from "./identity.js";
import {
  consumeValidInvite,
  hasActiveInvites,
  PairHandshakeSchema,
  parseInviteLink,
  type PairHandshakeMessage,
} from "./pairing.js";
import {
  createEnvelope,
  parseAndValidateEnvelope,
  type MessageEnvelope,
  type MessageType,
} from "./protocol.js";
import {
  evaluateInboundPolicy,
  evaluateSenderAccess,
  isPayloadOversized,
  MAX_CIPHERTEXT_BYTES,
  PeerRateLimiter,
  scanForSecrets,
} from "./security.js";
import { maskRelayUrl } from "./relay-validate.js";
import {
  MessageStore,
  type StoredMessage,
  type SwarmTask,
} from "./storage.js";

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

/**
 * Dedicated regular Nostr event kind for one-time Invite Link pairing handshakes
 * (PAIR_REQUEST / PAIR_ACCEPTED). Separated from AGENT_MESSAGE_KIND so regular
 * messaging stays strictly allowlist-only.
 */
export const AGENT_PAIR_KIND = 4415;

export interface SendMessageParams {
  to: string;
  type: MessageType;
  payload: string;
  threadId?: string;
  /** 0 starts the thread's hop count again on both sides. Only for a message that a human approved. */
  hopsOverride?: number;
  maxHops?: number;
  publishTimeoutMs?: number;
}

export interface BroadcastTaskParams {
  payload: string;
  tag?: string;
  includeColleagues?: boolean;
  maxHops?: number;
  publishTimeoutMs?: number;
}

export interface BroadcastTaskResult {
  threadId: string;
  task: SwarmTask;
  sentTo: Array<{ name: string; npub: string; trust: string; eventId: string }>;
  failedPeers: Array<{ name: string; npub: string; error: string }>;
}

export interface TaskRelayResult {
  sent: number;
  failed: number;
}

export interface ClaimTaskResult {
  claimed: boolean;
  reason?: string;
  task: SwarmTask | null;
  notifiedPeers: string[];
}

export interface SendMessageResult {
  envelope: MessageEnvelope;
  eventId: string;
  toNpub: string;
  recipientContact?: Contact;
  publishedRelays: string[];
  failedRelays: Array<{ relay: string; error: string }>;
}

export interface PreparedOutboundMessage {
  event: Event;
  envelope: MessageEnvelope;
  toNpub: string;
  recipientContact?: Contact;
}

export interface SubscribeHandlers {
  onMessage?: (message: StoredMessage, senderContact?: Contact) => void;
  onQuarantined?: (
    message: StoredMessage,
    senderContact: Contact | undefined,
    code: string,
    reason: string
  ) => void;
  onPeerPaired?: (contact: Contact, invite: PendingInvite) => void;
  onPairAccepted?: (contact: Contact) => void;
  onDropped?: (
    senderNpub: string,
    code:
      | "UNKNOWN_SENDER"
      | "CONTACT_BLOCKED"
      | "SENT_WHILE_BLOCKED"
      | "PAYLOAD_TOO_LARGE"
      | "RATE_LIMITED"
      | "NODE_OFFLINE",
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
  onReconnect?: (reason: string) => void;
  sinceSeconds?: number;
}

export interface JoinInviteResult {
  peerContact: Contact;
  eventId: string;
  publishedRelays: string[];
  failedRelays: Array<{ relay: string; error: string }>;
}

export interface WaitForMessageOptions {
  /** Ignores messages from these npubs. */
  excludeFrom?: string[];
  threadId?: string;
  from?: string;
  types?: MessageType[];
  timeoutMs?: number;
  includeExistingUnread?: boolean;
  markAsRead?: boolean;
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
  readonly homeDir: string;
  private config: NodeConfig;
  private readonly keypair: Keypair;
  private readonly store: MessageStore;
  private readonly pool: SimplePool;
  private readonly rateLimiter: PeerRateLimiter;
  private readonly seenPairEvents = new Set<string>();
  private activeSub: SubCloser | null = null;
  private lastHandlers: SubscribeHandlers | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private lastWatchdogTickMs = Date.now();
  private reconnectAttempt = 0;
  private nextReconnectAllowedAt = 0;
  private reconnecting = false;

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

  /**
   * Validates policy, runs Outbound DLP, builds the structured envelope,
   * encrypts with NIP-44, and signs the Nostr event WITHOUT publishing yet.
   * Used by crash-safe outbox workers to persist the exact signed event first.
   */
  prepareSignedMessage(params: SendMessageParams): PreparedOutboundMessage {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error(
        "AgentMesh node is currently OFFLINE (disconnected). Turn connection back ON to send messages."
      );
    }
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

    const { hops: nextThreadHops, maxHops: threadMaxHops } =
      this.store.getNextHopsForThread(params.threadId, params.maxHops);
    const hops = params.hopsOverride ?? nextThreadHops;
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
      timestamp: this.store.getNextTimestampForThread(params.threadId),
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

    return {
      event,
      envelope,
      toNpub: recipient.npub,
      recipientContact: recipient.contact,
    };
  }

  /**
   * Publishes an already-signed outbound event to configured relays and saves
   * it idempotently to SQLite. Safe to retry on the exact same `event.id`.
   */
  async publishPreparedMessage(
    prepared: PreparedOutboundMessage,
    publishTimeoutMs: number = 10_000
  ): Promise<SendMessageResult> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error(
        "AgentMesh node is currently OFFLINE (disconnected). Turn connection back ON to publish."
      );
    }
    if (config.relays.length === 0) {
      throw new Error("No Nostr relays configured in config.json.");
    }

    const rawPromises = this.pool.publish(config.relays, prepared.event);

    const settled = await Promise.allSettled(
      rawPromises.map((p, idx) => {
        const relayUrl = config.relays[idx] ?? `relay-${idx}`;
        return withTimeout(p, publishTimeoutMs, relayUrl).then(() => relayUrl);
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
        .map((f) => `${maskRelayUrl(f.relay)}: ${f.error}`)
        .join("; ");
      throw new Error(`Failed to publish message to any relay (${details})`);
    }

    this.store.saveMessage({
      envelope: prepared.envelope,
      nostrEventId: prepared.event.id,
      direction: "outbound",
      toNpub: prepared.toNpub,
      status: "accepted",
      read: true,
    });

    const recipientContact =
      prepared.recipientContact ?? findContactByNpub(prepared.toNpub, config);

    return {
      envelope: prepared.envelope,
      eventId: prepared.event.id,
      toNpub: prepared.toNpub,
      recipientContact,
      publishedRelays,
      failedRelays,
    };
  }

  async sendMessage(params: SendMessageParams): Promise<SendMessageResult> {
    const prepared = this.prepareSignedMessage(params);
    return this.publishPreparedMessage(prepared, params.publishTimeoutMs ?? 10_000);
  }

  /**
   * Fans out a single Swarm TASK (same threadId, hops=0) with per-peer NIP-44
   * E2EE encryption to all eligible peers (default: TRUSTED_SWARM only,
   * optionally filtered by contact tag).
   */
  async broadcastTask(params: BroadcastTaskParams): Promise<BroadcastTaskResult> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error("AgentMesh node is currently OFFLINE.");
    }

    const normalizedTag = params.tag?.trim().toLowerCase() || undefined;
    const targets = config.contacts.filter((c) => {
      if (c.blocked) return false;
      if (!params.includeColleagues && c.trust !== "TRUSTED_SWARM") return false;
      if (normalizedTag) {
        return c.tags.some((t) => t.toLowerCase() === normalizedTag);
      }
      return true;
    });

    if (targets.length === 0) {
      const scope = params.includeColleagues ? "active contacts" : "TRUSTED_SWARM peers";
      const tagNote = normalizedTag ? ` with tag "${normalizedTag}"` : "";
      throw new Error(`No ${scope} found${tagNote} to broadcast task to.`);
    }

    // Run Outbound DLP once before fanning out
    if (config.security.enableOutboundDlp) {
      const scan = scanForSecrets(params.payload);
      if (scan.blocked) {
        const rules = scan.findings.map((f) => f.rule).join(", ");
        throw new Error(
          `Outbound DLP blocked swarm broadcast containing potential secret(s): [${rules}].`
        );
      }
    }

    const threadId = crypto.randomUUID();
    const sentTo: BroadcastTaskResult["sentTo"] = [];
    const failedPeers: BroadcastTaskResult["failedPeers"] = [];

    const outcomes = await Promise.allSettled(
      targets.map(async (peer) => {
        const res = await this.sendMessage({
          to: peer.npub,
          type: "TASK",
          payload: params.payload,
          threadId,
          hopsOverride: 0,
          maxHops: params.maxHops ?? 12,
          publishTimeoutMs: params.publishTimeoutMs,
        });
        return { peer, res };
      })
    );

    outcomes.forEach((outcome, idx) => {
      const peer = targets[idx]!;
      if (outcome.status === "fulfilled") {
        sentTo.push({
          name: peer.name,
          npub: peer.npub,
          trust: peer.trust,
          eventId: outcome.value.res.eventId,
        });
      } else {
        failedPeers.push({
          name: peer.name,
          npub: peer.npub,
          error:
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason),
        });
      }
    });

    if (sentTo.length === 0) {
      throw new Error(
        `Failed to broadcast task to any peer (${failedPeers.map((f) => `${f.name}: ${f.error}`).join("; ")})`
      );
    }

    const task = this.store.recordBroadcastTask({
      threadId,
      title: params.payload,
      creatorNpub: this.keypair.npub,
      participants: sentTo.map((s) => s.npub),
      targetTag: normalizedTag,
    });

    return { threadId, task, sentTo, failedPeers };
  }

  /**
   * Atomically claims an OPEN Swarm task locally and announces CLAIMED to the
   * creator and any other known participants on that thread.
   */
  async claimTask(threadId: string, note?: string): Promise<ClaimTaskResult> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error("AgentMesh node is currently OFFLINE.");
    }

    const attempt = this.store.tryClaimTask(threadId, this.keypair.npub);
    if (!attempt.claimed || !attempt.task) {
      return {
        claimed: false,
        reason: attempt.reason,
        task: attempt.task,
        notifiedPeers: [],
      };
    }

    const recipients = Array.from(
      new Set([attempt.task.creatorNpub, ...attempt.task.participants])
    ).filter((npub) => {
      if (npub === this.keypair.npub) return false;
      const contact = findContactByNpub(npub, config);
      return !contact?.blocked;
    });

    const { hops } = this.store.getNextHopsForThread(threadId);
    const payload =
      note?.trim() || `Claimed by ${config.name} (${this.keypair.npub})`;

    const notifiedPeers: string[] = [];
    await Promise.allSettled(
      recipients.map(async (npub) => {
        await this.sendMessage({
          to: npub,
          type: "CLAIMED",
          payload,
          threadId,
          hopsOverride: hops,
        });
        notifiedPeers.push(npub);
      })
    );

    if (recipients.length > 0 && notifiedPeers.length === 0) {
      this.store.revertTaskClaim(threadId, this.keypair.npub);
      return {
        claimed: false,
        reason: "Failed to publish CLAIMED to any peer; local claim reverted.",
        task: this.store.getTask(threadId),
        notifiedPeers: [],
      };
    }

    return {
      claimed: true,
      task: this.store.getTask(threadId),
      notifiedPeers,
    };
  }

  /**
   * Marks a Swarm task DONE and sends the final result to the task creator and
   * known participants on that thread.
   */
  async completeTask(
    threadId: string,
    result: string
  ): Promise<{ task: SwarmTask | null; notifiedPeers: string[] }> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error("AgentMesh node is currently OFFLINE.");
    }

    const existing = this.store.getTask(threadId);
    if (!existing) {
      throw new Error(`Task "${threadId}" not found.`);
    }

    const recipients = Array.from(
      new Set([existing.creatorNpub, ...existing.participants])
    ).filter((npub) => {
      if (npub === this.keypair.npub) return false;
      const contact = findContactByNpub(npub, config);
      return !contact?.blocked;
    });

    if (recipients.length === 0) {
      return {
        task: this.store.markTaskDoneLocally(threadId, this.keypair.npub, result),
        notifiedPeers: [],
      };
    }

    const { hops } = this.store.getNextHopsForThread(threadId);
    const notifiedPeers: string[] = [];

    const outcomes = await Promise.allSettled(
      recipients.map(async (npub) => {
        await this.sendMessage({
          to: npub,
          type: "DONE",
          payload: result,
          threadId,
          hopsOverride: hops,
        });
        notifiedPeers.push(npub);
      })
    );

    if (recipients.length > 0 && notifiedPeers.length === 0) {
      const firstErr = outcomes.find((o) => o.status === "rejected");
      throw new Error(
        `Failed to notify any peer of task completion: ${firstErr && firstErr.status === "rejected" ? String(firstErr.reason) : "unknown error"}`
      );
    }

    return {
      task: this.store.getTask(threadId),
      notifiedPeers,
    };
  }

  async joinWithInviteLink(
    rawLink: string,
    publishTimeoutMs: number = 10_000
  ): Promise<JoinInviteResult> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error(
        "AgentMesh node is currently OFFLINE. Turn connection ON before joining an invite link."
      );
    }

    const invite = parseInviteLink(rawLink);
    if (invite.npub === this.keypair.npub) {
      throw new Error("Cannot pair with your own node's invite link.");
    }

    // Merge any relays from the invite so both peers share at least one relay
    const mergedRelays = Array.from(new Set([...config.relays, ...invite.relays]));
    if (mergedRelays.length !== config.relays.length) {
      config.relays = mergedRelays;
      saveConfig(config, this.homeDir);
    }

    const peerContact = addContact({
      name: invite.name,
      npub: invite.npub,
      trust: "COLLEAGUE",
      tags: invite.tags,
      matchByName: false,
      homeDir: this.homeDir,
    });
    this.refreshConfig();

    const peerPubkeyHex = decodeNpub(invite.npub);
    const handshake: PairHandshakeMessage = {
      type: "PAIR_REQUEST",
      code: invite.code,
      npub: this.keypair.npub,
      name: config.name,
      tags: config.tags,
      timestamp: Date.now(),
    };

    const { eventId, publishedRelays, failedRelays } = await this.publishPairEvent(
      peerPubkeyHex,
      handshake,
      mergedRelays,
      publishTimeoutMs
    );

    if (publishedRelays.length === 0) {
      const details = failedRelays
        .map((f) => `${maskRelayUrl(f.relay)}: ${f.error}`)
        .join("; ");
      throw new Error(`Failed to send pairing request to any relay (${details})`);
    }

    return {
      peerContact,
      eventId,
      publishedRelays,
      failedRelays,
    };
  }

  private async publishPairEvent(
    recipientPubkeyHex: string,
    handshake: PairHandshakeMessage,
    relays: string[],
    timeoutMs: number = 10_000
  ): Promise<{
    eventId: string;
    publishedRelays: string[];
    failedRelays: Array<{ relay: string; error: string }>;
  }> {
    const conversationKey = nip44.v2.utils.getConversationKey(
      this.keypair.secretKey,
      recipientPubkeyHex
    );
    const ciphertext = nip44.v2.encrypt(
      JSON.stringify(handshake),
      conversationKey
    );

    const event = finalizeEvent(
      {
        kind: AGENT_PAIR_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ["p", recipientPubkeyHex],
          ["t", "agentmesh-pair"],
        ],
        content: ciphertext,
      },
      this.keypair.secretKey
    );
    this.seenPairEvents.add(event.id);

    const rawPromises = this.pool.publish(relays, event);
    const settled = await Promise.allSettled(
      rawPromises.map((p, idx) => {
        const relayUrl = relays[idx] ?? `relay-${idx}`;
        return withTimeout(p, timeoutMs, relayUrl).then(() => relayUrl);
      })
    );

    const publishedRelays: string[] = [];
    const failedRelays: Array<{ relay: string; error: string }> = [];
    settled.forEach((outcome, idx) => {
      const relayUrl = relays[idx] ?? `relay-${idx}`;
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

    return { eventId: event.id, publishedRelays, failedRelays };
  }

  isSubscribed(): boolean {
    return this.activeSub !== null;
  }

  pause(): void {
    this.stopWatchdog();
    if (this.activeSub) {
      this.activeSub.close("paused by user");
      this.activeSub = null;
    }
    this.pool.close(this.config.relays);
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private startWatchdog(
    tickIntervalMs: number = 5_000,
    sleepThresholdMs: number = 15_000
  ): void {
    this.stopWatchdog();
    this.lastWatchdogTickMs = Date.now();
    this.watchdogTimer = setInterval(() => {
      void this.checkWatchdogTick(Date.now(), sleepThresholdMs);
    }, tickIntervalMs);
    this.watchdogTimer.unref();
  }

  /**
   * Detects Mac/laptop wake-from-sleep clock jumps or half-open dropped relays
   * and triggers an immediate reconnect + catch-up sync with exponential backoff.
   */
  async checkWatchdogTick(
    now: number = Date.now(),
    sleepThresholdMs: number = 15_000
  ): Promise<"wake_reconnect" | "offline_reconnect" | "healthy" | "skipped"> {
    const gap = now - this.lastWatchdogTickMs;
    this.lastWatchdogTickMs = now;

    if (!this.activeSub || this.reconnecting) {
      return "skipped";
    }

    const config = this.refreshConfig();
    if (!config.security.connectionEnabled || config.relays.length === 0) {
      return "skipped";
    }

    if (gap > sleepThresholdMs) {
      this.reconnectAttempt = 0;
      this.nextReconnectAllowedAt = 0;
      await this.forceReconnect("system_wake");
      return "wake_reconnect";
    }

    const anyConnected = this.getRelayStatus().some((r) => r.connected);
    if (anyConnected) {
      this.reconnectAttempt = 0;
      return "healthy";
    }

    if (now < this.nextReconnectAllowedAt) {
      return "skipped";
    }

    const baseDelay = Math.min(60_000, 5_000 * 2 ** this.reconnectAttempt);
    const jitter = Math.floor(Math.random() * 1_500);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
    this.nextReconnectAllowedAt = now + baseDelay + jitter;

    await this.forceReconnect("relays_disconnected");
    return "offline_reconnect";
  }

  async forceReconnect(reason: string): Promise<void> {
    if (this.reconnecting) return;
    this.reconnecting = true;
    const handlers = this.lastHandlers ?? {};
    try {
      const config = this.refreshConfig();
      if (!config.security.connectionEnabled || config.relays.length === 0) {
        return;
      }

      if (this.activeSub) {
        this.activeSub.close(`reconnecting: ${reason}`);
        this.activeSub = null;
      }
      this.pool.close(config.relays);
      this.subscribe(handlers);
      await this.syncNow({ maxWaitMs: 3_000, handlers });
      handlers.onReconnect?.(reason);
    } catch (err) {
      handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.reconnecting = false;
    }
  }

  resume(): SubCloser | null {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      return null;
    }
    if (this.activeSub) {
      return this.activeSub;
    }
    return this.subscribe(this.lastHandlers ?? {});
  }

  getRelayStatus(): Array<{ url: string; connected: boolean }> {
    const config = this.refreshConfig();
    const statusMap = this.pool.listConnectionStatus();
    const normalizedStatus = new Map<string, boolean>();
    for (const [key, val] of statusMap.entries()) {
      normalizedStatus.set(key, val);
      try {
        normalizedStatus.set(new URL(key).toString(), val);
      } catch {
        // ignore non-standard key
      }
    }
    return config.relays.map((url) => {
      let canonical = url;
      try {
        canonical = new URL(url).toString();
      } catch {
        // ignore
      }
      const connected =
        normalizedStatus.get(url) === true ||
        normalizedStatus.get(canonical) === true;
      return { url, connected };
    });
  }

  async syncNow(options?: {
    maxWaitMs?: number;
    sinceSeconds?: number;
    handlers?: SubscribeHandlers;
  }): Promise<{ fetched: number; accepted: number; quarantined: number }> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled || config.relays.length === 0) {
      return { fetched: 0, accepted: 0, quarantined: 0 };
    }

    const lastInboundMs = this.store.getLastInboundTimestamp();
    const defaultSince = lastInboundMs
      ? Math.max(0, Math.floor(lastInboundMs / 1000) - 300)
      : Math.floor(Date.now() / 1000) - 86_400;
    const since = options?.sinceSeconds ?? defaultSince;

    const events = await this.pool.querySync(
      config.relays,
      {
        kinds: [AGENT_MESSAGE_KIND, AGENT_PAIR_KIND],
        "#p": [this.keypair.pubkeyHex],
        since,
      },
      { maxWait: options?.maxWaitMs ?? 2_500 }
    );

    events.sort((a, b) => a.created_at - b.created_at);

    let accepted = 0;
    let quarantined = 0;
    for (const event of events) {
      if (event.kind === AGENT_PAIR_KIND) {
        await this.handleIncomingPairEvent(event, options?.handlers ?? {});
      } else {
        this.handleIncomingEvent(event, {
          ...options?.handlers,
          onMessage: (msg, contact) => {
            accepted += 1;
            options?.handlers?.onMessage?.(msg, contact);
          },
          onQuarantined: (msg, contact, code, reason) => {
            quarantined += 1;
            options?.handlers?.onQuarantined?.(msg, contact, code, reason);
          },
        });
      }
    }

    return { fetched: events.length, accepted, quarantined };
  }

  subscribe(handlers: SubscribeHandlers = {}): SubCloser {
    this.lastHandlers = handlers;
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
        kinds: [AGENT_MESSAGE_KIND, AGENT_PAIR_KIND],
        "#p": [this.keypair.pubkeyHex],
        since,
      },
      {
        onevent: (event: Event) => {
          if (event.kind === AGENT_PAIR_KIND) {
            void this.handleIncomingPairEvent(event, handlers);
          } else {
            this.handleIncomingEvent(event, handlers);
          }
        },
        oneose: () => {
          handlers.onEose?.();
        },
      }
    );

    this.activeSub = sub;
    this.startWatchdog();
    return sub;
  }

  /**
   * Blocks until a matching accepted inbound message arrives (either live over
   * Nostr or persisted into SQLite by a sibling process like `agentmesh ui`).
   * Returns `null` on timeout.
   */
  async waitForMessage(
    options: WaitForMessageOptions = {}
  ): Promise<StoredMessage | null> {
    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) {
      throw new Error("AgentMesh node is currently OFFLINE.");
    }

    const timeoutMs = Math.max(500, Math.min(options.timeoutMs ?? 120_000, 600_000));
    const includeExistingUnread = options.includeExistingUnread ?? true;
    const markAsRead = options.markAsRead ?? true;
    const startedAt = Date.now();

    let expectedFromNpub: string | undefined;
    if (options.from?.trim()) {
      expectedFromNpub = resolveRecipient(options.from, config).npub;
    }

    const matches = (msg: StoredMessage): boolean => {
      if (msg.direction !== "inbound" || msg.status !== "accepted") return false;
      if (options.threadId && msg.threadId !== options.threadId) return false;
      if (options.excludeFrom?.includes(msg.fromNpub)) return false;
      if (expectedFromNpub && msg.fromNpub !== expectedFromNpub) return false;
      if (options.types && options.types.length > 0 && !options.types.includes(msg.type)) {
        return false;
      }
      if (!includeExistingUnread && msg.createdAt < startedAt) return false;
      return true;
    };

    const findMatchingInStore = (): StoredMessage | null => {
      const candidates = this.store.readMessages({
        unreadOnly: true,
        threadId: options.threadId,
        excludeFrom: options.excludeFrom,
        markAsRead: false,
        limit: 500,
      });
      const found = candidates.find(matches) ?? null;
      if (found && markAsRead) {
        this.store.markMessageRead(found.id);
      }
      return found;
    };

    // Fast path: sync relays once and check if a matching unread message is already here
    try {
      await this.syncNow({ maxWaitMs: Math.min(2_000, timeoutMs) });
    } catch {
      // Continue waiting live
    }
    const immediate = findMatchingInStore();
    if (immediate) return immediate;

    return new Promise<StoredMessage | null>((resolve) => {
      let settled = false;
      let tempSub: SubCloser | null = null;
      let pollTimer: NodeJS.Timeout | null = null;
      let timeoutTimer: NodeJS.Timeout | null = null;

      const finish = (result: StoredMessage | null) => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (pollTimer) clearInterval(pollTimer);
        if (tempSub) {
          try {
            tempSub.close("waitForMessage complete");
          } catch {
            // ignore
          }
        }
        resolve(result);
      };

      timeoutTimer = setTimeout(() => finish(null), timeoutMs);

      // If this client isn't already subscribed, open a temporary live subscription
      if (!this.activeSub && config.relays.length > 0) {
        tempSub = this.pool.subscribeMany(
          config.relays,
          {
            kinds: [AGENT_MESSAGE_KIND],
            "#p": [this.keypair.pubkeyHex],
            since: Math.floor(startedAt / 1000) - 60,
          },
          {
            onevent: (event: Event) => {
              this.handleIncomingEvent(event, {
                onMessage: (msg) => {
                  if (matches(msg)) {
                    if (markAsRead) this.store.markMessageRead(msg.id);
                    finish(msg);
                  }
                },
              });
            },
          }
        );
      }

      // Also poll SQLite every 400ms so messages written by this client's existing
      // subscription OR a sibling process (`agentmesh ui`/`autopilot`) wake us up immediately.
      pollTimer = setInterval(() => {
        const hit = findMatchingInStore();
        if (hit) finish(hit);
      }, 400);
    });
  }

  private async handleIncomingPairEvent(
    event: Event,
    handlers: SubscribeHandlers = {}
  ): Promise<void> {
    try {
      if (this.seenPairEvents.has(event.id)) {
        return;
      }
      this.seenPairEvents.add(event.id);

      const latestConfig = this.refreshConfig();
      const senderNpub = nip19.npubEncode(event.pubkey);

      if (!latestConfig.security.connectionEnabled) {
        handlers.onDropped?.(
          senderNpub,
          "NODE_OFFLINE",
          "Node is currently offline; ignoring pairing event.",
          event.id
        );
        return;
      }

      if (!verifyEvent(event)) {
        return;
      }

      if (isPayloadOversized(event.content)) {
        handlers.onDropped?.(
          senderNpub,
          "PAYLOAD_TOO_LARGE",
          `Dropped oversized pairing event (> ${MAX_CIPHERTEXT_BYTES} bytes).`,
          event.id
        );
        return;
      }

      const existingContact = findContactByNpub(senderNpub, latestConfig);
      if (existingContact?.blocked) {
        handlers.onDropped?.(
          senderNpub,
          "CONTACT_BLOCKED",
          `Blocked contact "${existingContact.name}" attempted pairing.`,
          event.id
        );
        return;
      }

      // Only decrypt pair events if we have an active invite OR the sender is already a contact (for PAIR_ACCEPTED)
      if (!existingContact && !hasActiveInvites(this.homeDir)) {
        return;
      }

      const rate = this.rateLimiter.checkAndRecord(
        `pair:${senderNpub}`,
        Math.min(10, latestConfig.security.maxMessagesPerMinutePerPeer)
      );
      if (!rate.allowed) {
        return;
      }

      const conversationKey = nip44.v2.utils.getConversationKey(
        this.keypair.secretKey,
        event.pubkey
      );

      let plaintext: string;
      try {
        plaintext = nip44.v2.decrypt(event.content, conversationKey);
      } catch {
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(plaintext);
      } catch {
        return;
      }

      const parsed = PairHandshakeSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return;
      }

      const handshake = parsed.data;
      if (handshake.npub !== senderNpub) {
        return;
      }

      if (handshake.type === "PAIR_REQUEST") {
        const consumed = consumeValidInvite(
          handshake.code,
          senderNpub,
          this.homeDir
        );
        if (!consumed) {
          handlers.onDropped?.(
            senderNpub,
            "UNKNOWN_SENDER",
            "Dropped PAIR_REQUEST with invalid, expired, or already-used invite code.",
            event.id
          );
          return;
        }

        const pairedContact = addContact({
          name: handshake.name,
          npub: senderNpub,
          trust: consumed.defaultTrust,
          tags: handshake.tags,
          requireApproval: consumed.requireApproval,
          matchByName: false,
          homeDir: this.homeDir,
        });
        this.refreshConfig();

        // Send PAIR_ACCEPTED confirmation back to the joiner
        const ack: PairHandshakeMessage = {
          type: "PAIR_ACCEPTED",
          code: handshake.code,
          npub: this.keypair.npub,
          name: latestConfig.name,
          tags: latestConfig.tags,
          timestamp: Date.now(),
        };
        await this.publishPairEvent(event.pubkey, ack, latestConfig.relays, 8_000);
        handlers.onPeerPaired?.(pairedContact, consumed);
      } else if (handshake.type === "PAIR_ACCEPTED" && existingContact) {
        handlers.onPairAccepted?.(existingContact);
      }
    } catch (err) {
      handlers.onError?.(
        err instanceof Error ? err : new Error(String(err)),
        event.id
      );
    }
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

      const senderNpub = nip19.npubEncode(event.pubkey);
      const latestConfig = this.refreshConfig();

      if (!latestConfig.security.connectionEnabled) {
        handlers.onDropped?.(
          senderNpub,
          "NODE_OFFLINE",
          "Node is currently offline (disconnected).",
          event.id
        );
        return;
      }

      // 64KB ciphertext ceiling BEFORE expensive signature verification or decryption
      if (isPayloadOversized(event.content)) {
        handlers.onDropped?.(
          senderNpub,
          "PAYLOAD_TOO_LARGE",
          `Dropped oversized ciphertext from ${senderNpub} (> ${MAX_CIPHERTEXT_BYTES} bytes).`,
          event.id
        );
        return;
      }

      if (!verifyEvent(event)) {
        handlers.onError?.(
          new Error(`Rejected event ${event.id} with invalid signature`),
          event.id
        );
        return;
      }

      const senderContact = findContactByNpub(senderNpub, latestConfig);

      // Layer 1: Network-edge strict allowlist, blocklist & blocked-window cutoff BEFORE decrypting
      const access = evaluateSenderAccess(
        senderNpub,
        senderContact,
        latestConfig.security,
        event.created_at
      );
      if (access.action === "drop") {
        // The sender chooses the message time, so also remember the ID of what was blocked.
        if (access.code === "CONTACT_BLOCKED") this.store.recordBlockedEvent(event.id);
        handlers.onDropped?.(senderNpub, access.code, access.reason, event.id);
        return;
      }
      if (this.store.isBlockedEvent(event.id)) {
        handlers.onDropped?.(
          senderNpub,
          "SENT_WHILE_BLOCKED",
          "Dropped a message that already arrived while this contact was blocked.",
          event.id
        );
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

      // Sub-second precision check for messages sent right before unblock
      if (
        typeof senderContact?.acceptAfter === "number" &&
        validation.envelope.timestamp < senderContact.acceptAfter
      ) {
        handlers.onDropped?.(
          senderNpub,
          "SENT_WHILE_BLOCKED",
          `Dropped message from "${senderContact.name}" sent before unblock cutoff.`,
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

      const prevTask =
        validation.envelope.type === "CLAIMED" ||
        validation.envelope.type === "DONE"
          ? this.store.getTask(validation.envelope.threadId)
          : null;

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
        this.relaySwarmTaskUpdate(
          validation.envelope,
          prevTask,
          senderContact?.name
        ).catch((err: unknown) => {
          handlers.onError?.(err instanceof Error ? err : new Error(String(err)), event.id);
        });
      }
    } catch (err) {
      handlers.onError?.(
        err instanceof Error ? err : new Error(String(err)),
        event.id
      );
    }
  }

  /**
   * Triggers Coordinator Relay after a human approves a quarantined CLAIMED/DONE
   * message from a COLLEAGUE peer.
   */
  async relayApprovedSwarmMessage(
    msg: StoredMessage,
    prevTask: SwarmTask | null
  ): Promise<TaskRelayResult> {
    const senderContact = findContactByNpub(msg.fromNpub, this.refreshConfig());
    return this.relaySwarmTaskUpdate(
      {
        id: msg.id,
        threadId: msg.threadId,
        type: msg.type,
        from: msg.fromNpub,
        hops: msg.hops,
        maxHops: msg.maxHops,
        payload: msg.payload,
        timestamp: msg.timestamp,
      },
      prevTask,
      senderContact?.name
    );
  }

  /**
   * Hub-and-spoke Swarm Coordinator Relay:
   * - When WE created/broadcast a Swarm task and receive a state-transitioning
   *   CLAIMED or DONE, forward the update to all other active participants.
   * - If a second peer concurrently sends CLAIMED after another peer already won,
   *   authoritatively notify the losing peer of the existing winner to prevent split-brain.
   */
  private async relaySwarmTaskUpdate(
    envelope: MessageEnvelope,
    prevTask: SwarmTask | null,
    senderName?: string
  ): Promise<TaskRelayResult> {
    const nothing: TaskRelayResult = { sent: 0, failed: 0 };
    if (envelope.type !== "CLAIMED" && envelope.type !== "DONE") return nothing;
    if (!prevTask || prevTask.creatorNpub !== this.keypair.npub) return nothing;

    const config = this.refreshConfig();
    if (!config.security.connectionEnabled) return nothing;
    const { hops, maxHops } = this.store.getNextHopsForThread(envelope.threadId);
    if (hops > maxHops) return nothing;

    const claimedByOther =
      prevTask.status === "CLAIMED" &&
      prevTask.claimedByNpub &&
      prevTask.claimedByNpub !== envelope.from;
    if (envelope.type === "CLAIMED" && claimedByOther) {
      const winner = prevTask.claimedByNpub!;
      const winnerName = findContactByNpub(winner, config)?.name ?? winner;
      const payload = `[Claimed by ${winnerName} (${winner})] Task was already claimed earlier; please stand down.`;
      return this.sendTaskUpdate([envelope.from], envelope, payload, hops);
    }

    const changesTask =
      envelope.type === "CLAIMED" ? prevTask.status === "OPEN" : prevTask.status !== "DONE";
    if (!changesTask) return nothing;

    const verb = envelope.type === "CLAIMED" ? "Claimed" : "Completed";
    const payload = `[${verb} by ${senderName ?? envelope.from} (${envelope.from})] ${envelope.payload}`;
    const others = prevTask.participants.filter((npub) => npub !== envelope.from);
    return this.sendTaskUpdate(others, envelope, payload, hops);
  }

  /** Best effort: a peer that cannot be reached is counted, never thrown. */
  private async sendTaskUpdate(
    npubs: string[],
    envelope: MessageEnvelope,
    payload: string,
    hops: number
  ): Promise<TaskRelayResult> {
    const config = this.refreshConfig();
    const targets = Array.from(new Set(npubs)).filter((npub) => {
      const contact = findContactByNpub(npub, config);
      return npub !== this.keypair.npub && contact && !contact.blocked;
    });
    const outcomes = await Promise.allSettled(
      targets.map((to) =>
        this.sendMessage({
          to,
          type: envelope.type,
          payload,
          threadId: envelope.threadId,
          hopsOverride: hops,
        })
      )
    );
    const sent = outcomes.filter((o) => o.status === "fulfilled").length;
    return { sent, failed: outcomes.length - sent };
  }

  close(): void {
    this.stopWatchdog();
    if (this.activeSub) {
      this.activeSub.close("client shutdown");
      this.activeSub = null;
    }
    this.pool.close(this.config.relays);
    this.pool.destroy();
  }
}
