import Database from "better-sqlite3";
import type { MessageType } from "../protocol.js";
import { ABANDONED_JOB_MS } from "../wake/store.js";

export type DraftState = "writing" | "ready" | "failed" | "sending" | "sent" | "discarded";

export interface Draft {
  messageId: string;
  state: DraftState;
  replyType: MessageType;
  text: string;
  error: string | null;
}

/** A crash can leave a draft in "writing" or "sending". */
const STUCK_MS = 5 * 60_000;

const COLUMNS = "d.message_id AS messageId, d.state, d.reply_type AS replyType, d.text, d.error";

/** A claim is no answer, and neither is an approved draft for another question in the thread. */
const NOT_ANSWERED = `NOT EXISTS (
  SELECT 1 FROM messages o WHERE o.thread_id = m.thread_id AND o.direction = 'outbound'
    AND o.type != 'CLAIMED' AND o.created_at >= m.created_at
    AND NOT EXISTS (SELECT 1 FROM reply_drafts s WHERE s.sent_id = o.id AND s.message_id != m.id))`;

/** Suggested replies that wait for the user's approval. Shares messages.db with MessageStore. */
export class DraftStore {
  private readonly db: Database.Database;

  /** The MessageStore must have created the database before. */
  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma("busy_timeout = 5000");
    this.migrate();
  }

  private migrate(): void {
    const exists = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'reply_drafts'");
    if (exists.get()) return;
    this.db
      .transaction(() => {
        if (exists.get()) return;
        this.db.exec(`
          CREATE TABLE reply_drafts (
            message_id TEXT PRIMARY KEY,
            state TEXT NOT NULL,
            reply_type TEXT NOT NULL DEFAULT 'ANSWER',
            text TEXT NOT NULL DEFAULT '',
            error TEXT,
            sent_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          -- Questions from before the first use get no draft on their own.
          INSERT INTO reply_drafts (message_id, state, created_at, updated_at)
            SELECT id, 'discarded', 0, 0 FROM messages WHERE direction = 'inbound' AND type = 'QUESTION';
        `);
      })
      .immediate();
  }

  /** Unanswered questions that nobody and nothing is working on, oldest first. */
  candidates(arrivedAfter: number, arrivedBefore: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT m.id FROM messages m
         WHERE m.direction = 'inbound' AND m.status = 'accepted' AND m.type = 'QUESTION'
           AND m.hops < m.max_hops AND m.created_at BETWEEN ? AND ? AND ${NOT_ANSWERED}
           AND NOT EXISTS (SELECT 1 FROM reply_drafts d WHERE d.message_id = m.id)
           AND NOT EXISTS (SELECT 1 FROM autopilot_jobs j WHERE j.message_id = m.id
             AND (j.state = 'sent' OR (j.state != 'failed' AND j.lease_until > ?)))
         ORDER BY m.created_at ASC`
      )
      .all(arrivedAfter, arrivedBefore, Date.now() - ABANDONED_JOB_MS) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  /** False when the draft is already being written, waits for approval or was sent. */
  begin(messageId: string, now: number = Date.now()): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO reply_drafts (message_id, state, created_at, updated_at) VALUES (?, 'writing', ?, ?)
         ON CONFLICT (message_id) DO UPDATE
           SET state = 'writing', error = NULL, created_at = excluded.created_at, updated_at = excluded.updated_at
           WHERE state IN ('failed', 'discarded')`
      )
      .run(messageId, now, now);
    return result.changes === 1;
  }

  /** Moves a draft on only from the expected state, so two clicks cannot send it twice. */
  move(messageId: string, from: DraftState[], to: DraftState, values: Partial<Pick<Draft, "text" | "replyType" | "error">> = {}): boolean {
    const result = this.db
      .prepare(
        `UPDATE reply_drafts SET state = ?, text = COALESCE(?, text), reply_type = COALESCE(?, reply_type),
           error = ?, updated_at = ?
         WHERE message_id = ? AND state IN (${from.map(() => "?").join(", ")})`
      )
      .run(to, values.text ?? null, values.replyType ?? null, values.error ?? null, Date.now(), messageId, ...from);
    return result.changes === 1;
  }

  markSent(messageId: string, sentId: string): void {
    this.db
      .prepare("UPDATE reply_drafts SET state = 'sent', sent_id = ?, updated_at = ? WHERE message_id = ?")
      .run(sentId, Date.now(), messageId);
  }

  get(messageId: string): Draft | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM reply_drafts d WHERE d.message_id = ?`).get(messageId);
    return (row as Draft | undefined) ?? null;
  }

  /** What the user should see. A reply sent from anywhere else makes a draft obsolete. */
  open(peerNpub: string): Draft[] {
    return this.db
      .prepare(
        `SELECT ${COLUMNS} FROM reply_drafts d JOIN messages m ON m.id = d.message_id
         WHERE m.from_npub = ? AND d.state IN ('writing', 'ready', 'failed', 'sending') AND ${NOT_ANSWERED}`
      )
      .all(peerNpub) as Draft[];
  }

  isAnswered(messageId: string): boolean {
    return !this.db.prepare(`SELECT 1 FROM messages m WHERE m.id = ? AND ${NOT_ANSWERED}`).get(messageId);
  }

  readyCounts(): Record<string, number> {
    const rows = this.db
      .prepare(
        `SELECT m.from_npub AS npub, COUNT(*) AS n FROM reply_drafts d JOIN messages m ON m.id = d.message_id
         WHERE d.state = 'ready' AND ${NOT_ANSWERED} GROUP BY m.from_npub`
      )
      .all() as Array<{ npub: string; n: number }>;
    return Object.fromEntries(rows.map((row) => [row.npub, row.n]));
  }

  writtenSince(peerNpub: string, since: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM reply_drafts d JOIN messages m ON m.id = d.message_id
         WHERE m.from_npub = ? AND d.created_at >= ?`
      )
      .get(peerNpub, since) as { n: number };
    return row.n;
  }

  recoverStuck(now: number = Date.now()): void {
    const update = this.db.prepare(
      "UPDATE reply_drafts SET state = ?, error = ?, updated_at = ? WHERE state = ? AND updated_at < ?"
    );
    update.run("failed", "Interrupted. Try again.", now, "writing", now - STUCK_MS);
    // It may have been sent just before the crash, so the user decides.
    update.run("ready", "Sending was interrupted. Check that it did not arrive already.", now, "sending", now - STUCK_MS);
  }

  close(): void {
    this.db.close();
  }
}
