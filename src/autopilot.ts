import type { Event } from "nostr-tools/pure";
import {
  findContactByNpub,
  type AutopilotConfig,
  type AutopilotProviderKind,
  type Contact,
  type NodeConfig,
} from "./identity.js";
import type { NostrClient, PreparedOutboundMessage, SendMessageResult } from "./nostr.js";
import type { MessageEnvelope, MessageType } from "./protocol.js";
import {
  createClaudeCliResponder,
  createProviderResponder,
  resolveClaudeBinary,
  withInstalledProvider,
  supportsReadOnlyTools,
} from "./providers.js";
import { writeReply, type AutopilotResponder } from "./reply-writer.js";
import { sanitizeDisplayName } from "./security.js";
import type { AutopilotJob, ClaimedAutopilotWork, MessageStore, StoredMessage } from "./storage.js";
import { isWorkerRunning } from "./worker/lock.js";

export { createClaudeCliResponder, resolveClaudeBinary };

/**
 * Only message types that expect an answer trigger autopilot.
 * ANSWER / DONE / CLAIMED / STATUS never auto-reply, preventing ping-pong loops.
 */
const AUTOPILOT_TRIGGER_TYPES: ReadonlySet<MessageType> = new Set([
  "QUESTION",
  "TASK",
]);

const NEEDS_APPROVAL = "Not sent: replies now wait for your approval.";

/** Autopilot never starts answering a question older than this, wherever it was found. */
export const MAX_QUESTION_AGE_MS = 24 * 60 * 60 * 1_000;

export function isRecentEnoughToAnswer(
  msg: Pick<StoredMessage, "timestamp">,
  now: number = Date.now()
): boolean {
  return msg.timestamp >= now - MAX_QUESTION_AGE_MS;
}

export type { AutopilotResponder, AutopilotResponderContext } from "./reply-writer.js";

export interface AutopilotOptions {
  nostr: NostrClient;
  store: MessageStore;
  model?: string;
  /** Optional provider config override (otherwise reads latest config.autopilot dynamically). */
  providerConfig?: Partial<AutopilotConfig>;
  /** Allow read-only codebase tools (Read,Glob,Grep) for TRUSTED_SWARM only. COLLEAGUE is always zero-tools. */
  allowSwarmReadOnly?: boolean;
  /** Stop answering while the user chose "reply only after my approval" (default: false). */
  followReplyMode?: boolean;
  /** Crash-recovery lease duration in ms (default: 120_000). */
  leaseMs?: number;
  /** Max retry attempts before transitioning a job to 'failed' (default: 3). */
  maxAttempts?: number;
  responder?: AutopilotResponder;
  onReplySent?: (result: SendMessageResult, original: StoredMessage) => void;
  onError?: (err: Error, original: StoredMessage) => void;
  onLog?: (line: string) => void;
}

export class AutopilotEngine {
  private readonly nostr: NostrClient;
  private readonly store: MessageStore;
  private readonly customResponder?: AutopilotResponder;
  private readonly providerOverride?: Partial<AutopilotConfig>;
  private readonly allowSwarmReadOnly: boolean;
  private readonly followReplyMode: boolean;
  private readonly leaseMs: number;
  private readonly maxAttempts: number;
  private readonly onReplySent?: AutopilotOptions["onReplySent"];
  private readonly onError?: AutopilotOptions["onError"];
  private readonly onLog?: AutopilotOptions["onLog"];

  private readonly inFlightIds = new Set<string>();
  /** Messages the user asked the AI to answer, which is an approval by itself. */
  private readonly requestedIds = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private pollTimer: NodeJS.Timeout | null = null;
  private pollSinceTimestamp = 0;

  constructor(options: AutopilotOptions) {
    this.nostr = options.nostr;
    this.store = options.store;
    this.allowSwarmReadOnly = options.allowSwarmReadOnly === true;
    this.followReplyMode = options.followReplyMode === true;
    this.leaseMs = options.leaseMs ?? 120_000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.customResponder = options.responder;
    this.providerOverride = options.providerConfig ?? (options.model ? { model: options.model } : undefined);
    this.onReplySent = options.onReplySent;
    this.onError = options.onError;
    this.onLog = options.onLog;
  }

  private resolveResponder(nodeConfig: NodeConfig): {
    responder: AutopilotResponder;
    providerLabel: string;
    provider?: AutopilotProviderKind;
  } {
    if (this.customResponder) {
      return { responder: this.customResponder, providerLabel: "custom-fn" };
    }
    const merged = this.providerOverride?.provider
      ? { ...nodeConfig.autopilot, ...this.providerOverride }
      : withInstalledProvider({ ...nodeConfig.autopilot, ...this.providerOverride });
    const label = merged.model ? `${merged.provider}:${merged.model}` : merged.provider;
    return {
      responder: createProviderResponder(merged),
      providerLabel: label,
      provider: merged.provider,
    };
  }

  shouldHandle(msg: StoredMessage): boolean {
    if (msg.direction !== "inbound") return false;
    if (msg.status !== "accepted") return false;
    if (!AUTOPILOT_TRIGGER_TYPES.has(msg.type)) return false;
    if (msg.hops >= msg.maxHops) return false;
    if (this.inFlightIds.has(msg.id)) return false;
    return true;
  }

  enqueue(
    msg: StoredMessage,
    senderContact?: Contact,
    options?: { skipDbClaim?: boolean; existingJob?: AutopilotJob; requestedByUser?: boolean }
  ): boolean {
    if (!this.shouldHandle(msg)) {
      return false;
    }

    let job: AutopilotJob | undefined = options?.existingJob;
    if (!options?.skipDbClaim) {
      const claimed = this.store.claimSingleAutopilotJob(msg.id, {
        leaseMs: this.leaseMs,
      });
      if (!claimed) {
        return false;
      }
      job = claimed.job;
    }

    this.inFlightIds.add(msg.id);
    if (options?.requestedByUser) this.requestedIds.add(msg.id);
    this.queue = this.queue
      .then(() => this.processWork({ message: msg, job }, senderContact))
      .finally(() => {
        this.inFlightIds.delete(msg.id);
        this.requestedIds.delete(msg.id);
      })
      .catch(() => {
        // Keep queue alive after errors
      });
    return true;
  }

  /**
   * Poll SQLite for:
   * 1) Expired crash-recovery leases (`claimed` or `answered` outbox jobs)
   * 2) Unhandled inbound messages inserted by sibling processes (`agentmesh mcp`)
   */
  pollOnce(sinceTimestamp: number = this.pollSinceTimestamp): number {
    const config = this.nostr.refreshConfig();
    if (!config.security.connectionEnabled) return 0;
    if (this.followReplyMode && !config.security.autopilotEnabled) {
      // Messages from this time belong to the user, also after automatic replies are turned on.
      this.pollSinceTimestamp = Date.now();
      this.store.failExpiredAutopilotJobs(NEEDS_APPROVAL);
      return 0;
    }

    const claimedList: ClaimedAutopilotWork[] =
      this.store.claimPendingAutopilotJobs({
        sinceTimestamp,
        leaseMs: this.leaseMs,
        maxAttempts: this.maxAttempts,
        limit: 10,
      });

    let count = 0;
    for (const work of claimedList) {
      const contact = findContactByNpub(work.message.fromNpub, config);
      if (
        this.enqueue(work.message, contact, {
          skipDbClaim: true,
          existingJob: work.job,
        })
      ) {
        count += 1;
      }
    }
    return count;
  }

  startPolling(options?: { intervalMs?: number; sinceTimestamp?: number }): void {
    this.stopPolling();
    this.pollSinceTimestamp = options?.sinceTimestamp ?? 0;
    const intervalMs = options?.intervalMs ?? 1_500;
    this.pollOnce(this.pollSinceTimestamp);
    this.pollTimer = setInterval(() => {
      this.pollOnce(this.pollSinceTimestamp);
    }, intervalMs);
    this.pollTimer.unref();
  }

  stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async drain(): Promise<void> {
    await this.queue;
  }

  /** The user can switch to "after my approval" while replies are queued or being written. */
  private stoppedByReplyMode(msg: StoredMessage): boolean {
    if (!this.followReplyMode || this.requestedIds.has(msg.id)) return false;
    if (this.nostr.refreshConfig().security.autopilotEnabled) return false;
    if (this.store.getAutopilotJob(msg.id)) {
      this.store.recordAutopilotJobError(msg.id, NEEDS_APPROVAL, { maxAttempts: this.maxAttempts, permanent: true });
    }
    this.onLog?.(`[autopilot] ${NEEDS_APPROVAL}`);
    return true;
  }

  private async processWork(
    work: { message: StoredMessage; job?: AutopilotJob },
    senderContact?: Contact
  ): Promise<void> {
    const msg = work.message;
    const job = work.job ?? this.store.getAutopilotJob(msg.id) ?? undefined;

    const config = this.nostr.refreshConfig();
    if (!config.security.connectionEnabled) {
      return;
    }

    if (this.stoppedByReplyMode(msg)) return;

    const latestContact = findContactByNpub(msg.fromNpub, config);
    if (!latestContact || latestContact.blocked) {
      const reason = !latestContact
        ? "Recipient contact was removed; aborting autopilot reply."
        : `Recipient contact "${latestContact.name}" is blocked; aborting autopilot reply.`;
      if (job) {
        this.store.recordAutopilotJobError(msg.id, reason, {
          maxAttempts: this.maxAttempts,
          permanent: true,
        });
      }
      return;
    }

    const activeContact = latestContact;
    // Autopilot has no tools, so its DONE would close a task that the worker is about to do.
    if (msg.type === "TASK" && activeContact.trust === "TRUSTED_SWARM" && isWorkerRunning(this.nostr.homeDir)) {
      if (job) this.store.markAutopilotJobSent(msg.id);
      this.onLog?.("[autopilot] Left this TASK to the running worker.");
      return;
    }
    const senderName = sanitizeDisplayName(activeContact.name || msg.fromNpub);

    try {
      let prepared: PreparedOutboundMessage;

      // CRASH-RECOVERY OUTBOX PATH:
      // If a signed event was already persisted (`state === 'answered'`),
      // republish the EXACT same signed event without invoking the LLM again!
      if (
        job &&
        job.state === "answered" &&
        job.signedEventJson &&
        job.replyEnvelopeJson
      ) {
        this.onLog?.(
          `[autopilot] Replaying persisted outbox event for ${senderName} (attempt ${job.attempts}/${this.maxAttempts}, skipping LLM)`
        );
        prepared = {
          event: JSON.parse(job.signedEventJson) as Event,
          envelope: JSON.parse(job.replyEnvelopeJson) as MessageEnvelope,
          toNpub: msg.fromNpub,
          recipientContact: senderContact,
        };
      } else {
        // Enforce per-peer 24h autopilot quota before invoking Claude
        const dailyLimit = config.security.maxAutopilotRepliesPerDayPerPeer;
        if (dailyLimit > 0) {
          const usedToday = this.store.countAutopilotRepliesInWindow(
            msg.fromNpub,
            86_400_000
          );
          if (usedToday >= dailyLimit) {
            const quotaErr = `Daily autopilot quota reached for ${senderName} (${usedToday}/${dailyLimit} replies in 24h).`;
            if (job) {
              this.store.recordAutopilotJobError(msg.id, quotaErr, {
                maxAttempts: this.maxAttempts,
                permanent: true,
              });
            }
            this.onLog?.(`[autopilot:quota] ${quotaErr}`);
            this.onError?.(new Error(quotaErr), msg);
            return;
          }
        }

        const trust = activeContact.trust;
        // COLLEAGUE peers are ALWAYS zero-tools (cannot read files or run shell commands)
        const { responder, providerLabel, provider } = this.resolveResponder(config);
        const allowReadOnlyTools =
          trust === "TRUSTED_SWARM" &&
          this.allowSwarmReadOnly &&
          (provider === undefined || supportsReadOnlyTools(provider));
        const toolsLabel =
          provider === "custom"
            ? "set by your command"
            : allowReadOnlyTools
              ? "Read,Glob,Grep"
              : "NONE";

        this.onLog?.(
          `[autopilot] Generating reply via ${providerLabel} for ${msg.type} from ${senderName} (trust=${trust}, tools=${toolsLabel})...`
        );

        const { replyType, replyText } = await writeReply({
          node: config,
          store: this.store,
          message: msg,
          contact: activeContact,
          responder,
          allowReadOnlyTools,
        });

        if (this.stoppedByReplyMode(msg)) return;

        // Prepare (DLP scan + NIP-44 encrypt + sign) and persist to outbox BEFORE publishing
        prepared = this.nostr.prepareSignedMessage({
          to: msg.fromNpub,
          type: replyType,
          payload: replyText,
          threadId: msg.threadId,
        });

        if (job) {
          this.store.saveAutopilotOutbox({
            messageId: msg.id,
            replyType,
            replyPayload: replyText,
            signedEventJson: JSON.stringify(prepared.event),
            replyEnvelopeJson: JSON.stringify(prepared.envelope),
            leaseMs: this.leaseMs,
          });
        }
      }

      const sent = await this.nostr.publishPreparedMessage(prepared);
      if (job) {
        this.store.markAutopilotJobSent(msg.id);
      } else {
        this.store.markMessageRead(msg.id);
      }

      this.onLog?.(
        `[autopilot] Replied (${sent.envelope.type}) to ${senderName} on thread=${msg.threadId} (hops=${sent.envelope.hops}/${sent.envelope.maxHops})`
      );
      this.onReplySent?.(sent, msg);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const isPermanent = /Outbound DLP blocked|Hop limit exceeded|blocked contact/i.test(
        error.message
      );
      if (job) {
        this.store.recordAutopilotJobError(msg.id, error.message, {
          maxAttempts: this.maxAttempts,
          permanent: isPermanent,
        });
      }
      this.onLog?.(`[autopilot:error] ${error.message}`);
      this.onError?.(error, msg);
    }
  }
}
