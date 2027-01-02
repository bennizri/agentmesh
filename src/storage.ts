import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { getDatabasePath } from "./identity.js";
import {
  DEFAULT_MAX_HOPS,
  type MessageEnvelope,
  type MessageType,
} from "./protocol.js";

export type MessageDirection = "inbound" | "outbound";
export type MessageStatus =
  | "accepted"
  | "quarantined"
  | "rejected_max_hops"
  | "rejected_human";

export interface StoredMessage {
  id: string;
  nostrEventId: string;
  threadId: string;
  direction: MessageDirection;
  type: MessageType;
  fromNpub: string;
  toNpub: string;
  hops: number;
  maxHops: number;
  payload: string;
  timestamp: number;
  read: boolean;
  status: MessageStatus;
  createdAt: number;
}

export interface SaveMessageInput {
  envelope: MessageEnvelope;
  nostrEventId: string;
  direction: MessageDirection;
  toNpub: string;
  status?: MessageStatus;
  read?: boolean;
}

export interface ThreadState {
  threadId: string;
  lastHops: number;
  maxHops: number;
  messageCount: number;
  lastMessageAt: number;
}

export interface PeerSummary {
  peerNpub: string;
  lastMessageAt: number;
  lastPayload: string;
  lastType: MessageType;
  lastDirection: MessageDirection;
  unreadCount: number;
  quarantinedCount: number;
  totalCount: number;
}

export type AutopilotJobState = "claimed" | "answered" | "sent" | "failed";
export type SwarmTaskStatus = "OPEN" | "CLAIMED" | "DONE";

export interface SwarmTask {
  threadId: string;
  title: string;
  status: SwarmTaskStatus;
  creatorNpub: string;
  claimedByNpub: string | null;
  result: string | null;
  targetTag: string | null;
  participants: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AutopilotJob {
  messageId: string;
  peerNpub: string;
  threadId: string;
  state: AutopilotJobState;
  attempts: number;
  leaseUntil: number;
  replyType: MessageType | null;
  replyPayload: string | null;
  signedEventJson: string | null;
  replyEnvelopeJson: string | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ClaimedAutopilotWork {
  job: AutopilotJob;
  message: StoredMessage;
}

export interface HealthSummary {
  totalMessages: number;
  unreadInbound: number;
  quarantinedCount: number;
  lastInboundAt: number | null;
  lastOutboundAt: number | null;
  autopilot: {
    claimed: number;
    answered: number;
    sent: number;
    failed: number;
    recentFailures: Array<{
      messageId: string;
      peerNpub: string;
      attempts: number;
      lastError: string | null;
      updatedAt: number;
    }>;
  };
}

export interface ReadMessagesOptions {
  /** Leaves out (and keeps unread) messages from these npubs. */
  excludeFrom?: string[];
  unreadOnly?: boolean;
  threadId?: string;
  includeOutbound?: boolean;
  includeRejected?: boolean;
  markAsRead?: boolean;
  limit?: number;
}

interface MessageRow {
  id: string;
  nostr_event_id: string;
  thread_id: string;
  direction: MessageDirection;
  type: MessageType;
  from_npub: string;
  to_npub: string;
  hops: number;
  max_hops: number;
  payload: string;
  timestamp: number;
  read: number;
  status: MessageStatus;
  created_at: number;
}

interface ThreadRow {
  thread_id: string;
  last_hops: number;
  max_hops: number;
  message_count: number;
  last_message_at: number;
}

interface AutopilotJobRow {
  message_id: string;
  peer_npub: string;
  thread_id: string;
  state: AutopilotJobState;
  attempts: number;
  lease_until: number;
  reply_type: MessageType | null;
  reply_payload: string | null;
  signed_event_json: string | null;
  reply_envelope_json: string | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

interface SwarmTaskRow {
  thread_id: string;
  title: string;
  status: SwarmTaskStatus;
  creator_npub: string;
  claimed_by_npub: string | null;
  result: string | null;
  target_tag: string | null;
  participants_json: string;
  created_at: number;
  updated_at: number;
}

function rowToSwarmTask(row: SwarmTaskRow): SwarmTask {
  let participants: string[] = [];
  try {
    const parsed = JSON.parse(row.participants_json) as unknown;
    if (Array.isArray(parsed)) {
      participants = parsed.filter((p): p is string => typeof p === "string");
    }
  } catch {
    participants = [];
  }
  return {
    threadId: row.thread_id,
    title: row.title,
    status: row.status,
    creatorNpub: row.creator_npub,
    claimedByNpub: row.claimed_by_npub,
    result: row.result,
    targetTag: row.target_tag,
    participants,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToAutopilotJob(row: AutopilotJobRow): AutopilotJob {
  return {
    messageId: row.message_id,
    peerNpub: row.peer_npub,
    threadId: row.thread_id,
    state: row.state,
    attempts: row.attempts,
    leaseUntil: row.lease_until,
    replyType: row.reply_type,
    replyPayload: row.reply_payload,
    signedEventJson: row.signed_event_json,
    replyEnvelopeJson: row.reply_envelope_json,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToStoredMessage(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    nostrEventId: row.nostr_event_id,
    threadId: row.thread_id,
    direction: row.direction,
    type: row.type,
    fromNpub: row.from_npub,
    toNpub: row.to_npub,
    hops: row.hops,
    maxHops: row.max_hops,
    payload: row.payload,
    timestamp: row.timestamp,
    read: row.read === 1,
    status: row.status,
    createdAt: row.created_at,
  };
}

/** How far our timestamps follow a peer's fast clock. A peer chooses its own timestamps, so there is a limit. */
const MAX_CLOCK_LEAD_MS = 10 * 60_000;
/** Keeps the table small if a blocked contact sends a flood of messages. */
const BLOCKED_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;

export class MessageStore {
  private readonly db: Database.Database;

  constructor(dbPath: string = getDatabasePath()) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("busy_timeout = 5000");
    this.db.pragma("foreign_keys = ON");
    this.migrate();
    if (dbPath !== ":memory:") {
      for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
        try {
          if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
        } catch {
          // ignore on non-POSIX filesystems
        }
      }
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        nostr_event_id TEXT NOT NULL UNIQUE,
        thread_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
        type TEXT NOT NULL,
        from_npub TEXT NOT NULL,
        to_npub TEXT NOT NULL,
        hops INTEGER NOT NULL,
        max_hops INTEGER NOT NULL,
        payload TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        read INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'quarantined', 'rejected_max_hops', 'rejected_human')),
        autopilot_handled INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        thread_id TEXT PRIMARY KEY,
        last_hops INTEGER NOT NULL DEFAULT 0,
        max_hops INTEGER NOT NULL DEFAULT ${DEFAULT_MAX_HOPS},
        message_count INTEGER NOT NULL DEFAULT 0,
        last_message_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_thread_ts
        ON messages (thread_id, timestamp ASC);

      CREATE INDEX IF NOT EXISTS idx_messages_inbox
        ON messages (direction, status, read, timestamp ASC);

      CREATE INDEX IF NOT EXISTS idx_messages_event
        ON messages (nostr_event_id);

      CREATE TABLE IF NOT EXISTS blocked_events (
        nostr_event_id TEXT PRIMARY KEY,
        dropped_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS autopilot_jobs (
        message_id TEXT PRIMARY KEY,
        peer_npub TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('claimed', 'answered', 'sent', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 1,
        lease_until INTEGER NOT NULL,
        reply_type TEXT,
        reply_payload TEXT,
        signed_event_json TEXT,
        reply_envelope_json TEXT,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_autopilot_jobs_state_lease
        ON autopilot_jobs (state, lease_until);

      CREATE INDEX IF NOT EXISTS idx_autopilot_jobs_peer_created
        ON autopilot_jobs (peer_npub, created_at);

      CREATE TABLE IF NOT EXISTS tasks (
        thread_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLAIMED', 'DONE')),
        creator_npub TEXT NOT NULL,
        claimed_by_npub TEXT,
        result TEXT,
        target_tag TEXT,
        participants_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_status_updated
        ON tasks (status, updated_at DESC);
    `);

    // Safe migration for existing databases created before autopilot_handled existed
    const cols = this.db
      .prepare("PRAGMA table_info(messages)")
      .all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "autopilot_handled")) {
      this.db.exec(
        "ALTER TABLE messages ADD COLUMN autopilot_handled INTEGER NOT NULL DEFAULT 0;"
      );
      // Mark already-read inbound messages or threads with outbound replies as handled
      this.db.exec(`
        UPDATE messages
        SET autopilot_handled = 1
        WHERE direction = 'outbound'
           OR read = 1
           OR status != 'accepted'
           OR EXISTS (
             SELECT 1 FROM messages out_m
             WHERE out_m.thread_id = messages.thread_id
               AND out_m.direction = 'outbound'
               AND out_m.timestamp >= messages.timestamp
           );
      `);
    }
  }

  hasEvent(nostrEventId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM messages WHERE nostr_event_id = ? LIMIT 1")
      .get(nostrEventId);
    return row !== undefined;
  }

  /** Remembers only the ID of an event from a blocked contact, never its content. */
  recordBlockedEvent(nostrEventId: string, now: number = Date.now()): void {
    this.db
      .prepare("DELETE FROM blocked_events WHERE dropped_at < ?")
      .run(now - BLOCKED_EVENT_RETENTION_MS);
    this.db
      .prepare("INSERT OR IGNORE INTO blocked_events (nostr_event_id, dropped_at) VALUES (?, ?)")
      .run(nostrEventId, now);
  }

  isBlockedEvent(nostrEventId: string): boolean {
    return (
      this.db
        .prepare("SELECT 1 FROM blocked_events WHERE nostr_event_id = ? LIMIT 1")
        .get(nostrEventId) !== undefined
    );
  }

  saveMessage(input: SaveMessageInput): {
    inserted: boolean;
    message: StoredMessage;
  } {
    const status: MessageStatus = input.status ?? "accepted";
    const isRead =
      input.read ??
      (input.direction === "outbound" || status !== "accepted");
    const now = Date.now();

    const tx = this.db.transaction((): { inserted: boolean; message: StoredMessage } => {
      const insertResult = this.db
        .prepare(
          `INSERT OR IGNORE INTO messages (
            id, nostr_event_id, thread_id, direction, type,
            from_npub, to_npub, hops, max_hops, payload,
            timestamp, read, status, autopilot_handled, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.envelope.id,
          input.nostrEventId,
          input.envelope.threadId,
          input.direction,
          input.envelope.type,
          input.envelope.from,
          input.toNpub,
          input.envelope.hops,
          input.envelope.maxHops,
          input.envelope.payload,
          input.envelope.timestamp,
          isRead ? 1 : 0,
          status,
          input.direction === "outbound" || status !== "accepted" ? 1 : 0,
          now
        );

      const inserted = insertResult.changes > 0;

      if (inserted) {
        // When we reply on a thread (manually, via MCP, or via autopilot),
        // mark earlier inbound messages in that thread as handled so --catchup
        // or sibling autopilot processes never send duplicate replies.
        if (input.direction === "outbound") {
          this.db
            .prepare(
              `UPDATE messages
               SET autopilot_handled = 1
               WHERE thread_id = ?
                 AND direction = 'inbound'
                 AND timestamp <= ?`
            )
            .run(input.envelope.threadId, input.envelope.timestamp);
        }

        this.db
          .prepare(
            `INSERT INTO threads (thread_id, last_hops, max_hops, message_count, last_message_at)
             VALUES (?, ?, ?, 1, ?)
             ON CONFLICT(thread_id) DO UPDATE SET
               max_hops = MIN(threads.max_hops, excluded.max_hops),
               message_count = threads.message_count + 1,
               last_message_at = MAX(threads.last_message_at, excluded.last_message_at)`
          )
          .run(
            input.envelope.threadId,
            input.envelope.hops,
            input.envelope.maxHops,
            input.envelope.timestamp
          );

        // Hops count from the newest message with hops 0: the first one, or one that a human approved.
        // Taken from all messages and their send times, so late or reordered ones change nothing.
        this.db
          .prepare(
            `UPDATE threads SET last_hops = (
               SELECT MAX(hops) FROM messages
               WHERE thread_id = threads.thread_id AND timestamp >= COALESCE(
                 (SELECT MAX(timestamp) FROM messages WHERE thread_id = threads.thread_id AND hops = 0), 0)
             ) WHERE thread_id = ?`
          )
          .run(input.envelope.threadId);

        // Keep Swarm task board automatically synchronized from accepted TASK/CLAIMED/DONE events
        if (status === "accepted") {
          this.syncTaskFromEnvelope(input.envelope, input.toNpub, input.direction);
        }
      }

      const row = this.db
        .prepare("SELECT * FROM messages WHERE nostr_event_id = ? OR id = ? LIMIT 1")
        .get(input.nostrEventId, input.envelope.id) as MessageRow | undefined;

      if (!row) {
        throw new Error(`Failed to persist or retrieve message ${input.envelope.id}`);
      }

      return { inserted, message: rowToStoredMessage(row) };
    });

    return tx();
  }

  getThreadState(threadId: string): ThreadState | null {
    const row = this.db
      .prepare("SELECT * FROM threads WHERE thread_id = ?")
      .get(threadId) as ThreadRow | undefined;

    if (!row) return null;

    return {
      threadId: row.thread_id,
      lastHops: row.last_hops,
      maxHops: row.max_hops,
      messageCount: row.message_count,
      lastMessageAt: row.last_message_at,
    };
  }

  /** Later than every known message in the thread, also when a peer's clock is a few minutes ahead of ours. */
  getNextTimestampForThread(threadId?: string): number {
    const last = (threadId && this.getThreadState(threadId)?.lastMessageAt) || 0;
    const now = Date.now();
    return Math.min(Math.max(now, last + 1), now + MAX_CLOCK_LEAD_MS);
  }

  getNextHopsForThread(
    threadId?: string,
    defaultMaxHops: number = DEFAULT_MAX_HOPS
  ): { hops: number; maxHops: number } {
    if (!threadId) {
      return { hops: 0, maxHops: defaultMaxHops };
    }
    const existing = this.getThreadState(threadId);
    if (!existing) {
      return { hops: 0, maxHops: defaultMaxHops };
    }
    return {
      hops: existing.lastHops + 1,
      maxHops: existing.maxHops,
    };
  }

  readMessages(options: ReadMessagesOptions = {}): StoredMessage[] {
    const unreadOnly = options.unreadOnly ?? false;
    const includeOutbound = options.includeOutbound ?? false;
    const includeRejected = options.includeRejected ?? false;
    const markAsRead = options.markAsRead ?? true;
    const limit = options.limit ?? 100;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (!includeOutbound) {
      conditions.push("direction = 'inbound'");
    }

    if (!includeRejected) {
      conditions.push("status = 'accepted'");
    }

    if (unreadOnly) {
      conditions.push("read = 0");
    }

    if (options.threadId) {
      conditions.push("thread_id = ?");
      params.push(options.threadId);
    }

    if (options.excludeFrom?.length) {
      conditions.push(`from_npub NOT IN (${options.excludeFrom.map(() => "?").join(", ")})`);
      params.push(...options.excludeFrom);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const tx = this.db.transaction((): StoredMessage[] => {
      const rows = this.db
        .prepare(
          `SELECT * FROM messages ${whereClause} ORDER BY timestamp ASC LIMIT ?`
        )
        .all(...params, limit) as MessageRow[];

      const messages = rows.map(rowToStoredMessage);

      if (markAsRead) {
        const unreadInboundIds = rows
          .filter((r) => r.direction === "inbound" && r.read === 0)
          .map((r) => r.id);

        if (unreadInboundIds.length > 0) {
          const placeholders = unreadInboundIds.map(() => "?").join(", ");
          this.db
            .prepare(`UPDATE messages SET read = 1 WHERE id IN (${placeholders})`)
            .run(...unreadInboundIds);
        }
      }

      return messages;
    });

    return tx();
  }

  getLastInboundTimestamp(): number | null {
    const row = this.db
      .prepare(
        "SELECT MAX(timestamp) as max_ts FROM messages WHERE direction = 'inbound'"
      )
      .get() as { max_ts: number | null } | undefined;
    return row?.max_ts ?? null;
  }

  private syncTaskFromEnvelope(
    envelope: MessageEnvelope,
    toNpub: string,
    direction: MessageDirection = "inbound"
  ): void {
    const now = envelope.timestamp;
    const participants = Array.from(new Set([envelope.from, toNpub]));

    if (envelope.type === "TASK") {
      const existing = this.db
        .prepare("SELECT participants_json FROM tasks WHERE thread_id = ?")
        .get(envelope.threadId) as { participants_json: string } | undefined;

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO tasks (
              thread_id, title, status, creator_npub, participants_json, created_at, updated_at
            ) VALUES (?, ?, 'OPEN', ?, ?, ?, ?)`
          )
          .run(
            envelope.threadId,
            envelope.payload,
            envelope.from,
            JSON.stringify(participants),
            now,
            now
          );
      } else {
        const merged = Array.from(
          new Set([
            ...(JSON.parse(existing.participants_json) as string[]),
            ...participants,
          ])
        );
        this.db
          .prepare(
            `UPDATE tasks SET participants_json = ?, updated_at = MAX(updated_at, ?) WHERE thread_id = ?`
          )
          .run(JSON.stringify(merged), now, envelope.threadId);
      }
      return;
    }

    if (envelope.type === "CLAIMED") {
      const existing = this.db
        .prepare("SELECT * FROM tasks WHERE thread_id = ?")
        .get(envelope.threadId) as SwarmTaskRow | undefined;

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO tasks (
              thread_id, title, status, creator_npub, claimed_by_npub, participants_json, created_at, updated_at
            ) VALUES (?, ?, 'CLAIMED', ?, ?, ?, ?, ?)`
          )
          .run(
            envelope.threadId,
            envelope.payload || "(claimed task)",
            toNpub,
            envelope.from,
            JSON.stringify(participants),
            now,
            now
          );
      } else {
        const merged = Array.from(
          new Set([
            ...(JSON.parse(existing.participants_json) as string[]),
            ...participants,
          ])
        );
        const relayedOwnerMatch =
          direction === "inbound" && envelope.from === existing.creator_npub
            ? /^\[Claimed by [^\]]*\((npub1[02-9ac-hj-np-z]+)\)\]/.exec(
                envelope.payload
              )
            : null;
        const effectiveClaimer = relayedOwnerMatch?.[1] ?? envelope.from;

        if (
          existing.status === "OPEN" ||
          (direction === "inbound" &&
            existing.status === "CLAIMED" &&
            envelope.from === existing.creator_npub &&
            existing.claimed_by_npub !== effectiveClaimer)
        ) {
          this.db
            .prepare(
              `UPDATE tasks
               SET status = 'CLAIMED', claimed_by_npub = ?, participants_json = ?, updated_at = MAX(updated_at, ?)
               WHERE thread_id = ? AND status IN ('OPEN', 'CLAIMED')`
            )
            .run(effectiveClaimer, JSON.stringify(merged), now, envelope.threadId);
        } else {
          this.db
            .prepare(
              `UPDATE tasks
               SET participants_json = ?, updated_at = MAX(updated_at, ?)
               WHERE thread_id = ?`
            )
            .run(JSON.stringify(merged), now, envelope.threadId);
        }
      }
      return;
    }

    if (envelope.type === "DONE") {
      const existing = this.db
        .prepare("SELECT * FROM tasks WHERE thread_id = ?")
        .get(envelope.threadId) as SwarmTaskRow | undefined;

      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO tasks (
              thread_id, title, status, creator_npub, claimed_by_npub, result, participants_json, created_at, updated_at
            ) VALUES (?, ?, 'DONE', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            envelope.threadId,
            "(completed task)",
            toNpub,
            envelope.from,
            envelope.payload,
            JSON.stringify(participants),
            now,
            now
          );
      } else {
        const merged = Array.from(
          new Set([
            ...(JSON.parse(existing.participants_json) as string[]),
            ...participants,
          ])
        );
        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'DONE',
                 claimed_by_npub = COALESCE(claimed_by_npub, ?),
                 result = COALESCE(result, ?),
                 participants_json = ?,
                 updated_at = MAX(updated_at, ?)
             WHERE thread_id = ?`
          )
          .run(
            envelope.from,
            envelope.payload,
            JSON.stringify(merged),
            now,
            envelope.threadId
          );
      }
    }
  }

  recordBroadcastTask(input: {
    threadId: string;
    title: string;
    creatorNpub: string;
    participants: string[];
    targetTag?: string;
    timestamp?: number;
  }): SwarmTask {
    const now = input.timestamp ?? Date.now();
    const participants = Array.from(
      new Set([input.creatorNpub, ...input.participants])
    );
    this.db
      .prepare(
        `INSERT INTO tasks (
          thread_id, title, status, creator_npub, target_tag, participants_json, created_at, updated_at
        ) VALUES (?, ?, 'OPEN', ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          target_tag = COALESCE(excluded.target_tag, tasks.target_tag),
          participants_json = excluded.participants_json,
          updated_at = MAX(tasks.updated_at, excluded.updated_at)`
      )
      .run(
        input.threadId,
        input.title,
        input.creatorNpub,
        input.targetTag ?? null,
        JSON.stringify(participants),
        now,
        now
      );

    return this.getTask(input.threadId)!;
  }

  tryClaimTask(
    threadId: string,
    claimerNpub: string,
    now: number = Date.now()
  ): { claimed: boolean; reason?: string; task: SwarmTask | null } {
    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM tasks WHERE thread_id = ?")
        .get(threadId) as SwarmTaskRow | undefined;

      if (!existing) {
        return {
          claimed: false,
          reason: `Task "${threadId}" not found in local store.`,
          task: null,
        };
      }

      if (existing.status === "DONE") {
        return {
          claimed: false,
          reason: `Task "${threadId}" is already DONE.`,
          task: rowToSwarmTask(existing),
        };
      }

      if (
        existing.status === "CLAIMED" &&
        existing.claimed_by_npub &&
        existing.claimed_by_npub !== claimerNpub
      ) {
        return {
          claimed: false,
          reason: `Task "${threadId}" was already claimed by ${existing.claimed_by_npub}.`,
          task: rowToSwarmTask(existing),
        };
      }

      this.db
        .prepare(
          `UPDATE tasks
           SET status = 'CLAIMED', claimed_by_npub = ?, updated_at = ?
           WHERE thread_id = ?`
        )
        .run(claimerNpub, now, threadId);

      const updated = this.db
        .prepare("SELECT * FROM tasks WHERE thread_id = ?")
        .get(threadId) as SwarmTaskRow;
      return { claimed: true, task: rowToSwarmTask(updated) };
    });

    return tx();
  }

  getTask(threadId: string): SwarmTask | null {
    const row = this.db
      .prepare("SELECT * FROM tasks WHERE thread_id = ?")
      .get(threadId) as SwarmTaskRow | undefined;
    return row ? rowToSwarmTask(row) : null;
  }

  listTasks(options?: { status?: SwarmTaskStatus; limit?: number }): SwarmTask[] {
    const limit = options?.limit ?? 50;
    const rows = options?.status
      ? (this.db
          .prepare(
            `SELECT * FROM tasks WHERE status = ? ORDER BY updated_at DESC LIMIT ?`
          )
          .all(options.status, limit) as SwarmTaskRow[])
      : (this.db
          .prepare(`SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?`)
          .all(limit) as SwarmTaskRow[]);
    return rows.map(rowToSwarmTask);
  }

  markMessageRead(id: string): void {
    this.db.prepare("UPDATE messages SET read = 1 WHERE id = ?").run(id);
  }

  getMessageById(id: string): StoredMessage | null {
    const row = this.db
      .prepare("SELECT * FROM messages WHERE id = ? LIMIT 1")
      .get(id) as MessageRow | undefined;
    return row ? rowToStoredMessage(row) : null;
  }

  /**
   * Atomically claims a single message for autopilot with a crash-safe lease.
   * Returns null if already claimed/handled by another worker.
   */
  claimSingleAutopilotJob(
    messageId: string,
    options?: { leaseMs?: number; now?: number }
  ): ClaimedAutopilotWork | null {
    const now = options?.now ?? Date.now();
    const leaseMs = options?.leaseMs ?? 120_000;

    const tx = this.db.transaction((): ClaimedAutopilotWork | null => {
      const msgRow = this.db
        .prepare(
          `SELECT * FROM messages
           WHERE id = ?
             AND direction = 'inbound'
             AND status = 'accepted'
             AND autopilot_handled = 0`
        )
        .get(messageId) as MessageRow | undefined;

      if (!msgRow) return null;

      const existing = this.db
        .prepare("SELECT 1 FROM autopilot_jobs WHERE message_id = ? LIMIT 1")
        .get(messageId);
      if (existing) return null;

      this.db
        .prepare("UPDATE messages SET autopilot_handled = 1 WHERE id = ?")
        .run(messageId);

      this.db
        .prepare(
          `INSERT INTO autopilot_jobs (
            message_id, peer_npub, thread_id, state, attempts,
            lease_until, created_at, updated_at
          ) VALUES (?, ?, ?, 'claimed', 1, ?, ?, ?)`
        )
        .run(
          msgRow.id,
          msgRow.from_npub,
          msgRow.thread_id,
          now + leaseMs,
          now,
          now
        );

      const jobRow = this.db
        .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
        .get(messageId) as AutopilotJobRow;

      return {
        job: rowToAutopilotJob(jobRow),
        message: rowToStoredMessage(msgRow),
      };
    });

    return tx();
  }

  /**
   * Atomically:
   * 1) Reclaims expired in-flight leases (`claimed` or `answered` past `lease_until`)
   *    or marks them `failed` when `attempts >= maxAttempts`.
   * 2) Claims newly arrived unhandled inbound QUESTION/TASK messages (including
   *    messages inserted by sibling processes like `agentmesh mcp`).
   */
  claimPendingAutopilotJobs(options?: {
    sinceTimestamp?: number;
    leaseMs?: number;
    maxAttempts?: number;
    limit?: number;
    now?: number;
  }): ClaimedAutopilotWork[] {
    const sinceTimestamp = options?.sinceTimestamp ?? 0;
    const leaseMs = options?.leaseMs ?? 120_000;
    const maxAttempts = options?.maxAttempts ?? 3;
    const limit = options?.limit ?? 10;
    const now = options?.now ?? Date.now();

    const tx = this.db.transaction((): ClaimedAutopilotWork[] => {
      // Fail jobs that exhausted retries after their lease expired
      this.db
        .prepare(
          `UPDATE autopilot_jobs
           SET state = 'failed',
               last_error = COALESCE(last_error, 'Exceeded max retry attempts after lease expiration'),
               updated_at = ?
           WHERE state IN ('claimed', 'answered')
             AND lease_until <= ?
             AND attempts >= ?`
        )
        .run(now, now, maxAttempts);

      const results: ClaimedAutopilotWork[] = [];

      // 1) Reclaim expired retryable jobs (preserving `answered` outbox state!)
      const expiredRows = this.db
        .prepare(
          `SELECT * FROM autopilot_jobs
           WHERE state IN ('claimed', 'answered')
             AND lease_until <= ?
             AND attempts < ?
           ORDER BY updated_at ASC
           LIMIT ?`
        )
        .all(now, maxAttempts, limit) as AutopilotJobRow[];

      for (const jobRow of expiredRows) {
        const msgRow = this.db
          .prepare("SELECT * FROM messages WHERE id = ? LIMIT 1")
          .get(jobRow.message_id) as MessageRow | undefined;

        if (!msgRow) {
          this.db
            .prepare(
              `UPDATE autopilot_jobs
               SET state = 'failed', last_error = 'Source message missing', updated_at = ?
               WHERE message_id = ?`
            )
            .run(now, jobRow.message_id);
          continue;
        }

        const nextAttempts = jobRow.attempts + 1;
        this.db
          .prepare(
            `UPDATE autopilot_jobs
             SET attempts = ?, lease_until = ?, updated_at = ?
             WHERE message_id = ?`
          )
          .run(nextAttempts, now + leaseMs, now, jobRow.message_id);

        const updatedJob = this.db
          .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
          .get(jobRow.message_id) as AutopilotJobRow;

        results.push({
          job: rowToAutopilotJob(updatedJob),
          message: rowToStoredMessage(msgRow),
        });
      }

      const remaining = Math.max(0, limit - results.length);
      if (remaining === 0) return results;

      // 2) Claim brand-new unanswered inbound QUESTION/TASK messages
      const newRows = this.db
        .prepare(
          `SELECT * FROM messages
           WHERE direction = 'inbound'
             AND status = 'accepted'
             AND autopilot_handled = 0
             AND type IN ('QUESTION', 'TASK')
             AND hops < max_hops
             AND timestamp >= ?
             AND NOT EXISTS (
               SELECT 1 FROM messages out_m
               WHERE out_m.thread_id = messages.thread_id
                 AND out_m.direction = 'outbound'
                 AND out_m.timestamp >= messages.timestamp
             )
             AND NOT EXISTS (
               SELECT 1 FROM autopilot_jobs j
               WHERE j.message_id = messages.id
             )
           ORDER BY timestamp ASC
           LIMIT ?`
        )
        .all(sinceTimestamp, remaining) as MessageRow[];

      for (const msgRow of newRows) {
        this.db
          .prepare("UPDATE messages SET autopilot_handled = 1 WHERE id = ?")
          .run(msgRow.id);
        this.db
          .prepare(
            `INSERT INTO autopilot_jobs (
              message_id, peer_npub, thread_id, state, attempts,
              lease_until, created_at, updated_at
            ) VALUES (?, ?, ?, 'claimed', 1, ?, ?, ?)`
          )
          .run(
            msgRow.id,
            msgRow.from_npub,
            msgRow.thread_id,
            now + leaseMs,
            now,
            now
          );

        const jobRow = this.db
          .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
          .get(msgRow.id) as AutopilotJobRow;

        results.push({
          job: rowToAutopilotJob(jobRow),
          message: rowToStoredMessage(msgRow),
        });
      }

      return results;
    });

    return tx();
  }

  /**
   * Persist the signed reply event in the outbox BEFORE publishing to relays.
   * If a crash happens after this point, retries republish the exact same event
   * without calling the LLM again.
   */
  saveAutopilotOutbox(input: {
    messageId: string;
    replyType: MessageType;
    replyPayload: string;
    signedEventJson: string;
    replyEnvelopeJson: string;
    leaseMs?: number;
    now?: number;
  }): void {
    const now = input.now ?? Date.now();
    const leaseMs = input.leaseMs ?? 120_000;
    this.db
      .prepare(
        `UPDATE autopilot_jobs
         SET state = 'answered',
             reply_type = ?,
             reply_payload = ?,
             signed_event_json = ?,
             reply_envelope_json = ?,
             lease_until = ?,
             updated_at = ?
         WHERE message_id = ?`
      )
      .run(
        input.replyType,
        input.replyPayload,
        input.signedEventJson,
        input.replyEnvelopeJson,
        now + leaseMs,
        now,
        input.messageId
      );
  }

  markAutopilotJobSent(messageId: string, now: number = Date.now()): void {
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE autopilot_jobs
           SET state = 'sent', last_error = NULL, updated_at = ?
           WHERE message_id = ?`
        )
        .run(now, messageId);
      this.db
        .prepare("UPDATE messages SET read = 1, autopilot_handled = 1 WHERE id = ?")
        .run(messageId);
    });
    tx();
  }

  recordAutopilotJobError(
    messageId: string,
    errorMessage: string,
    options?: { maxAttempts?: number; retryDelayMs?: number; permanent?: boolean; now?: number }
  ): AutopilotJob | null {
    const now = options?.now ?? Date.now();
    const maxAttempts = options?.maxAttempts ?? 3;
    const retryDelayMs = options?.retryDelayMs ?? 10_000;

    const tx = this.db.transaction((): AutopilotJob | null => {
      const row = this.db
        .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
        .get(messageId) as AutopilotJobRow | undefined;
      if (!row) return null;

      const shouldFail = options?.permanent === true || row.attempts >= maxAttempts;
      if (shouldFail) {
        this.db
          .prepare(
            `UPDATE autopilot_jobs
             SET state = 'failed', last_error = ?, updated_at = ?
             WHERE message_id = ?`
          )
          .run(errorMessage, now, messageId);
      } else {
        this.db
          .prepare(
            `UPDATE autopilot_jobs
             SET lease_until = ?, last_error = ?, updated_at = ?
             WHERE message_id = ?`
          )
          .run(now + retryDelayMs, errorMessage, now, messageId);
      }

      const updated = this.db
        .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
        .get(messageId) as AutopilotJobRow;
      return rowToAutopilotJob(updated);
    });

    return tx();
  }

  /** Gives up jobs that nothing is working on, so that the user or a chat can answer instead. */
  failExpiredAutopilotJobs(reason: string, now: number = Date.now()): void {
    this.db
      .prepare(
        `UPDATE autopilot_jobs SET state = 'failed', last_error = COALESCE(last_error, ?), updated_at = ?
         WHERE state IN ('claimed', 'answered') AND lease_until <= ?`
      )
      .run(reason, now, now);
  }

  getAutopilotJob(messageId: string): AutopilotJob | null {
    const row = this.db
      .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
      .get(messageId) as AutopilotJobRow | undefined;
    return row ? rowToAutopilotJob(row) : null;
  }

  retryFailedAutopilotJob(messageId: string, now: number = Date.now()): AutopilotJob {
    const row = this.db
      .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
      .get(messageId) as AutopilotJobRow | undefined;
    if (!row) {
      throw new Error(`Autopilot job "${messageId}" not found.`);
    }
    const nextState: AutopilotJobState = row.signed_event_json
      ? "answered"
      : "claimed";
    this.db
      .prepare(
        `UPDATE autopilot_jobs
         SET state = ?, attempts = 0, lease_until = ?, last_error = NULL, updated_at = ?
         WHERE message_id = ?`
      )
      .run(nextState, now - 1, now, messageId);

    const updated = this.db
      .prepare("SELECT * FROM autopilot_jobs WHERE message_id = ?")
      .get(messageId) as AutopilotJobRow;
    return rowToAutopilotJob(updated);
  }

  countAutopilotRepliesInWindow(
    peerNpub: string,
    windowMs: number = 86_400_000,
    now: number = Date.now()
  ): number {
    const cutoff = now - windowMs;
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM autopilot_jobs
         WHERE peer_npub = ?
           AND state IN ('answered', 'sent')
           AND created_at >= ?`
      )
      .get(peerNpub, cutoff) as { cnt: number };
    return row.cnt;
  }

  getHealthSummary(): HealthSummary {
    const msgStats = this.db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(SUM(CASE WHEN direction = 'inbound' AND status = 'accepted' AND read = 0 THEN 1 ELSE 0 END), 0) as unread_in,
           COALESCE(SUM(CASE WHEN direction = 'inbound' AND status = 'quarantined' THEN 1 ELSE 0 END), 0) as quarantined,
           MAX(CASE WHEN direction = 'inbound' THEN timestamp END) as last_in,
           MAX(CASE WHEN direction = 'outbound' THEN timestamp END) as last_out
         FROM messages`
      )
      .get() as {
        total: number;
        unread_in: number;
        quarantined: number;
        last_in: number | null;
        last_out: number | null;
      };

    const jobCounts = this.db
      .prepare(
        `SELECT state, COUNT(*) as cnt FROM autopilot_jobs GROUP BY state`
      )
      .all() as Array<{ state: AutopilotJobState; cnt: number }>;

    const counts = { claimed: 0, answered: 0, sent: 0, failed: 0 };
    for (const c of jobCounts) {
      counts[c.state] = c.cnt;
    }

    const recentFailures = this.db
      .prepare(
        `SELECT message_id, peer_npub, attempts, last_error, updated_at
         FROM autopilot_jobs
         WHERE state = 'failed'
         ORDER BY updated_at DESC
         LIMIT 5`
      )
      .all() as Array<{
        message_id: string;
        peer_npub: string;
        attempts: number;
        last_error: string | null;
        updated_at: number;
      }>;

    return {
      totalMessages: msgStats.total,
      unreadInbound: msgStats.unread_in,
      quarantinedCount: msgStats.quarantined,
      lastInboundAt: msgStats.last_in,
      lastOutboundAt: msgStats.last_out,
      autopilot: {
        ...counts,
        recentFailures: recentFailures.map((f) => ({
          messageId: f.message_id,
          peerNpub: f.peer_npub,
          attempts: f.attempts,
          lastError: f.last_error,
          updatedAt: f.updated_at,
        })),
      },
    };
  }

  /** @deprecated Prefer claimPendingAutopilotJobs for crash-safe lease/outbox recovery. */
  claimMessageForAutopilot(id: string): boolean {
    return this.claimSingleAutopilotJob(id) !== null;
  }

  /** @deprecated Prefer claimPendingAutopilotJobs for crash-safe lease/outbox recovery. */
  claimPendingAutopilotMessages(options?: {
    sinceTimestamp?: number;
    limit?: number;
  }): StoredMessage[] {
    return this.claimPendingAutopilotJobs(options).map((w) => w.message);
  }

  getThreadMessages(threadId: string, limit: number = 12): StoredMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE thread_id = ? AND status = 'accepted'
         ORDER BY timestamp DESC
         LIMIT ?`
      )
      .all(threadId, limit) as MessageRow[];
    return rows.reverse().map(rowToStoredMessage);
  }

  listQuarantinedMessages(limit: number = 50): StoredMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE direction = 'inbound' AND status = 'quarantined'
         ORDER BY timestamp ASC
         LIMIT ?`
      )
      .all(limit) as MessageRow[];
    return rows.map(rowToStoredMessage);
  }

  getQuarantinedCount(): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM messages
         WHERE direction = 'inbound' AND status = 'quarantined'`
      )
      .get() as { cnt: number };
    return row.cnt;
  }

  /**
   * Lightweight watermark reflecting any insert, read-status change, or
   * quarantine decision made by this process or a sibling process (e.g. MCP/CLI).
   */
  getChangeWatermark(): string {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) as total,
           COALESCE(MAX(created_at), 0) as max_created,
           COALESCE(SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END), 0) as unread,
           COALESCE(SUM(CASE WHEN status = 'quarantined' THEN 1 ELSE 0 END), 0) as quarantined
         FROM messages`
      )
      .get() as {
        total: number;
        max_created: number;
        unread: number;
        quarantined: number;
      };
    return `${row.total}:${row.max_created}:${row.unread}:${row.quarantined}`;
  }

  getQuarantinedMessage(idOrPrefix: string): StoredMessage {
    return rowToStoredMessage(this.findQuarantinedByIdOrPrefix(idOrPrefix));
  }

  private findQuarantinedByIdOrPrefix(idOrPrefix: string): MessageRow {
    const trimmed = idOrPrefix.trim();
    if (!trimmed) {
      throw new Error("Message ID cannot be empty.");
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE direction = 'inbound' AND status = 'quarantined'
           AND (id = ? OR id LIKE ?)`
      )
      .all(trimmed, `${trimmed}%`) as MessageRow[];

    if (rows.length === 0) {
      throw new Error(`No quarantined message found matching "${trimmed}".`);
    }
    if (rows.length > 1) {
      throw new Error(
        `Prefix "${trimmed}" matched ${rows.length} quarantined messages. Provide more characters.`
      );
    }
    return rows[0]!;
  }

  approveQuarantinedMessage(idOrPrefix: string): StoredMessage {
    const tx = this.db.transaction((): StoredMessage => {
      const row = this.findQuarantinedByIdOrPrefix(idOrPrefix);
      this.db
        .prepare(
          `UPDATE messages SET status = 'accepted', read = 0 WHERE id = ?`
        )
        .run(row.id);

      const updated = this.db
        .prepare("SELECT * FROM messages WHERE id = ?")
        .get(row.id) as MessageRow;
      const msg = rowToStoredMessage(updated);

      if (
        msg.type === "TASK" ||
        msg.type === "CLAIMED" ||
        msg.type === "DONE"
      ) {
        this.syncTaskFromEnvelope(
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
          msg.toNpub
        );
      }

      return msg;
    });

    return tx();
  }

  rejectQuarantinedMessage(idOrPrefix: string): StoredMessage {
    const row = this.findQuarantinedByIdOrPrefix(idOrPrefix);
    this.db
      .prepare(
        `UPDATE messages SET status = 'rejected_human', read = 1 WHERE id = ?`
      )
      .run(row.id);

    const updated = this.db
      .prepare("SELECT * FROM messages WHERE id = ?")
      .get(row.id) as MessageRow;
    return rowToStoredMessage(updated);
  }

  revertTaskClaim(threadId: string, claimantNpub: string): void {
    this.db
      .prepare(
        `UPDATE tasks
         SET status = 'OPEN', claimed_by_npub = NULL, updated_at = ?
         WHERE thread_id = ? AND status = 'CLAIMED' AND claimed_by_npub = ?`
      )
      .run(Date.now(), threadId, claimantNpub);
  }

  markTaskDoneLocally(
    threadId: string,
    byNpub: string,
    result: string
  ): SwarmTask | null {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE tasks
         SET status = 'DONE',
             claimed_by_npub = COALESCE(claimed_by_npub, ?),
             result = COALESCE(result, ?),
             updated_at = MAX(updated_at, ?)
         WHERE thread_id = ?`
      )
      .run(byNpub, result, now, threadId);
    return this.getTask(threadId);
  }

  /**
   * Returns full human-viewable timeline with a peer (inbound + outbound +
   * quarantined cards) for the local messaging UI. Does NOT mark messages as
   * read so the local AI's MCP inbox unread state stays intact.
   */
  getConversationMessages(peerNpub: string, limit: number = 200): StoredMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE (from_npub = ? OR to_npub = ?)
           AND status IN ('accepted', 'quarantined', 'rejected_max_hops')
         ORDER BY timestamp DESC
         LIMIT ?`
      )
      .all(peerNpub, peerNpub, limit) as MessageRow[];
    return rows.reverse().map(rowToStoredMessage);
  }

  getPeerSummaries(): PeerSummary[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE status IN ('accepted', 'quarantined')
         ORDER BY timestamp ASC`
      )
      .all() as MessageRow[];

    const byPeer = new Map<string, PeerSummary>();
    for (const row of rows) {
      const peerNpub = row.direction === "inbound" ? row.from_npub : row.to_npub;
      const existing = byPeer.get(peerNpub);
      const isUnread = row.direction === "inbound" && row.status === "accepted" && row.read === 0;
      const isQuarantined = row.direction === "inbound" && row.status === "quarantined";

      if (!existing) {
        byPeer.set(peerNpub, {
          peerNpub,
          lastMessageAt: row.timestamp,
          lastPayload: row.payload,
          lastType: row.type,
          lastDirection: row.direction,
          unreadCount: isUnread ? 1 : 0,
          quarantinedCount: isQuarantined ? 1 : 0,
          totalCount: 1,
        });
      } else {
        existing.totalCount += 1;
        if (isUnread) existing.unreadCount += 1;
        if (isQuarantined) existing.quarantinedCount += 1;
        if (row.timestamp >= existing.lastMessageAt) {
          existing.lastMessageAt = row.timestamp;
          existing.lastPayload = row.payload;
          existing.lastType = row.type;
          existing.lastDirection = row.direction;
        }
      }
    }

    return Array.from(byPeer.values()).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
  }

  close(): void {
    this.db.close();
  }
}
