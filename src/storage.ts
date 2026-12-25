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

export interface ReadMessagesOptions {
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

export class MessageStore {
  private readonly db: Database.Database;

  constructor(dbPath: string = getDatabasePath()) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.migrate();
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
               last_hops = MAX(threads.last_hops, excluded.last_hops),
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
   * Atomically claims a single message for autopilot so two processes sharing
   * the same SQLite DB can never reply to the same message twice.
   */
  claimMessageForAutopilot(id: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE messages
         SET autopilot_handled = 1
         WHERE id = ?
           AND direction = 'inbound'
           AND status = 'accepted'
           AND autopilot_handled = 0`
      )
      .run(id);
    return res.changes > 0;
  }

  /**
   * Atomically claims unhandled inbound QUESTION/TASK messages from SQLite,
   * even if they were inserted by a sibling process (e.g. `agentmesh mcp`).
   */
  claimPendingAutopilotMessages(options?: {
    sinceTimestamp?: number;
    limit?: number;
  }): StoredMessage[] {
    const sinceTimestamp = options?.sinceTimestamp ?? 0;
    const limit = options?.limit ?? 10;

    const tx = this.db.transaction((): StoredMessage[] => {
      const rows = this.db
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
           ORDER BY timestamp ASC
           LIMIT ?`
        )
        .all(sinceTimestamp, limit) as MessageRow[];

      if (rows.length > 0) {
        const placeholders = rows.map(() => "?").join(", ");
        this.db
          .prepare(
            `UPDATE messages SET autopilot_handled = 1 WHERE id IN (${placeholders})`
          )
          .run(...rows.map((r) => r.id));
      }

      return rows.map(rowToStoredMessage);
    });

    return tx();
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
    const row = this.findQuarantinedByIdOrPrefix(idOrPrefix);
    this.db
      .prepare(
        `UPDATE messages SET status = 'accepted', read = 0 WHERE id = ?`
      )
      .run(row.id);

    const updated = this.db
      .prepare("SELECT * FROM messages WHERE id = ?")
      .get(row.id) as MessageRow;
    return rowToStoredMessage(updated);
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
         ORDER BY timestamp ASC
         LIMIT ?`
      )
      .all(peerNpub, peerNpub, limit) as MessageRow[];
    return rows.map(rowToStoredMessage);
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
