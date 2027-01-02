import { MAX_QUESTION_AGE_MS } from "../autopilot.js";
import { findContactByNpub, getDatabasePath, type Contact } from "../identity.js";
import type { NostrClient } from "../nostr.js";
import { createProviderResponder, withInstalledProvider } from "../providers.js";
import { writeReply, type AutopilotResponder } from "../reply-writer.js";
import type { MessageStore, StoredMessage } from "../storage.js";
import { isAlive } from "../wake/processes.js";
import { WakeStore, type ProcessCheck } from "../wake/store.js";
import { DraftStore, type Draft } from "./store.js";

const DAY_MS = 24 * 60 * 60_000;

export interface DraftEngineOptions {
  nostr: NostrClient;
  store: MessageStore;
  responder?: AutopilotResponder;
  onChange?: () => void;
  onReady?: (message: StoredMessage, contact: Contact) => void;
  pollMs?: number;
  /** Time for an open chat or a waiting agent to take the message first. */
  settleMs?: number;
  alive?: ProcessCheck;
}

/**
 * "Reply only after my approval" for every AI provider: writes a suggested reply when no open
 * chat can be woken, and sends it only when the user approves it.
 */
export class DraftEngine {
  private readonly drafts: DraftStore;
  private readonly wake: WakeStore;
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> = Promise.resolve();
  private queued = 0;

  constructor(private readonly options: DraftEngineOptions) {
    const dbPath = getDatabasePath(options.nostr.homeDir);
    this.drafts = new DraftStore(dbPath);
    this.wake = new WakeStore(dbPath);
  }

  start(): void {
    this.timer = setInterval(() => this.safePoll(), this.options.pollMs ?? 2_000);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.drafts.close();
    this.wake.close();
  }

  /** A locked database or a half-written config must not stop the app. The next poll tries again. */
  private safePoll(): void {
    try {
      this.poll();
    } catch (err) {
      console.error(`[WARN] Could not check for new questions: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Starts the draft for the oldest new question. An open Claude Code or Codex chat asks the user itself. */
  poll(): void {
    if (this.queued > 0) return;
    this.drafts.recoverStuck();
    const { security } = this.options.nostr.refreshConfig();
    if (security.autopilotEnabled || !security.connectionEnabled) return;
    const now = Date.now();
    const ids = this.drafts.candidates(now - MAX_QUESTION_AGE_MS, now - (this.options.settleMs ?? 10_000));
    if (ids.length === 0 || this.wake.openChats(this.options.alive ?? isAlive).length > 0) return;
    // One at a time, so a queue of slow drafts never looks stuck.
    for (const id of ids) {
      const message = this.options.store.getMessageById(id);
      if (message && this.withinQuota(message.fromNpub) && this.write(id)) return;
    }
  }

  /** Returns false when there is nothing to write. The result arrives through `onChange`. */
  write(messageId: string): boolean {
    const message = this.options.store.getMessageById(messageId);
    if (!message || message.direction !== "inbound" || message.status !== "accepted") return false;
    if (!this.contactOf(message)) return false;
    if (this.drafts.isAnswered(messageId) || !this.drafts.begin(messageId)) return false;
    this.options.onChange?.();
    this.queued += 1;
    this.writing = this.writing
      .then(() => this.generate(message))
      .catch(() => {})
      .finally(() => {
        this.queued -= 1;
      });
    return true;
  }

  /** Like `write`, for a click: says why nothing will be written. */
  request(messageId: string): void {
    if (this.drafts.isAnswered(messageId)) throw new Error("This was already answered.");
    if (!this.write(messageId)) throw new Error("A suggestion cannot be written for this message now.");
  }

  /** Waits for the drafts that are being written. */
  async drain(): Promise<void> {
    await this.writing;
  }

  /** `text` is what the user saw and approved, so that is what is sent. */
  async send(messageId: string, text: string): Promise<void> {
    const message = this.options.store.getMessageById(messageId);
    const draft = this.drafts.get(messageId);
    if (!message || !draft) throw new Error("This draft no longer exists.");
    if (!text.trim()) throw new Error("The reply is empty.");
    if (this.drafts.isAnswered(messageId)) throw new Error("This question was already answered.");
    if (!this.contactOf(message)) throw new Error("This contact is disconnected.");
    if (!this.drafts.move(messageId, ["ready"], "sending", { text })) throw new Error("This draft was already handled.");
    let sentId: string;
    try {
      const sent = await this.options.nostr.sendMessage({
        to: message.fromNpub,
        type: draft.replyType,
        payload: text.trim(),
        threadId: message.threadId,
        hopsOverride: 0,
      });
      sentId = sent.envelope.id;
    } catch (err) {
      this.drafts.move(messageId, ["sending"], "ready");
      throw err;
    }
    this.drafts.markSent(messageId, sentId);
    this.options.store.markMessageRead(messageId);
    this.options.onChange?.();
  }

  discard(messageId: string): boolean {
    const discarded = this.drafts.move(messageId, ["ready", "failed"], "discarded");
    if (discarded) this.options.onChange?.();
    return discarded;
  }

  open(peerNpub: string): Draft[] {
    return this.drafts.open(peerNpub);
  }

  readyCounts(): Record<string, number> {
    return this.drafts.readyCounts();
  }

  private contactOf(message: StoredMessage): Contact | null {
    const contact = findContactByNpub(message.fromNpub, this.options.nostr.refreshConfig());
    return contact && !contact.blocked ? contact : null;
  }

  private withinQuota(peerNpub: string): boolean {
    const limit = this.options.nostr.refreshConfig().security.maxAutopilotRepliesPerDayPerPeer;
    if (limit <= 0) return true;
    const used =
      this.drafts.writtenSince(peerNpub, Date.now() - DAY_MS) +
      this.options.store.countAutopilotRepliesInWindow(peerNpub, DAY_MS);
    return used < limit;
  }

  private async generate(message: StoredMessage): Promise<void> {
    const node = this.options.nostr.refreshConfig();
    const contact = this.contactOf(message);
    try {
      if (!contact) throw new Error("This contact is disconnected.");
      const { replyType, replyText } = await writeReply({
        node,
        store: this.options.store,
        message,
        contact,
        responder: this.options.responder ?? createProviderResponder(withInstalledProvider(node.autopilot)),
        allowReadOnlyTools: false,
        replyHops: 0,
      });
      this.drafts.move(message.id, ["writing"], "ready", { text: replyText, replyType });
      if (!this.drafts.isAnswered(message.id)) this.options.onReady?.(message, contact);
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      this.drafts.move(message.id, ["writing"], "failed", { error });
    }
    this.options.onChange?.();
  }
}
