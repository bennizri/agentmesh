import Database from "better-sqlite3";
import type { MessageType } from "../protocol.js";

/** An open Claude Code or Codex chat. `watcherPid` is the process that waits for messages on its behalf. */
export interface WakeChat {
  chatId: string;
  /** The program that runs the chat, or 0 when it is not known. */
  hostPid: number;
  /** Tells the program apart from a later one with the same pid. 0 when it is not known. */
  hostStartedAt: number;
  watcherPid: number;
  token: string;
  transcriptPath: string;
  lastActive: number;
  /** Folder the chat works in, shown to the user. */
  cwd?: string;
}

export type ProcessCheck = (pid: number, startedAt?: number) => boolean;

export interface PendingMessage {
  id: string;
  threadId: string;
  type: MessageType;
  fromNpub: string;
  createdAt: number;
  notifiedChat: string | null;
}

/** The same program even if the clock was corrected after it started. */
const SAME_START_MS = 2 * 60_000;

/** Marks messages that were already unread when wake-ups were first used. */
const BEFORE_FIRST_USE = "";

/** Without a known program, a chat that was not used for this long counts as closed. */
const UNKNOWN_HOST_MS = 12 * 60 * 60_000;

/** Autopilot retries a job soon after its lease ends. After this long, nothing works on it. */
export const ABANDONED_JOB_MS = 5 * 60_000;

const PENDING_SQL = `
  SELECT m.id, m.thread_id AS threadId, m.type, m.from_npub AS fromNpub,
         m.created_at AS createdAt, n.chat_id AS notifiedChat
  FROM messages m
  LEFT JOIN wake_notices n ON n.message_id = m.id
  WHERE m.direction = 'inbound' AND m.status = 'accepted' AND m.read = 0
    AND m.type != 'CLAIMED' AND m.created_at <= ?
    AND (n.chat_id IS NULL OR n.chat_id != '${BEFORE_FIRST_USE}')
    AND NOT EXISTS (SELECT 1 FROM autopilot_jobs j WHERE j.message_id = m.id AND (j.state = 'sent' OR (j.state != 'failed' AND j.lease_until > ?)))
    AND NOT (m.type = 'TASK' AND EXISTS (
      SELECT 1 FROM tasks t WHERE t.thread_id = m.thread_id AND t.status != 'OPEN'))
  ORDER BY m.created_at ASC`;

/** Which chats are open and which messages each was told about. Shares messages.db with MessageStore. */
export class WakeStore {
  private readonly db: Database.Database;

  /** The MessageStore must have created the database before. */
  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma("busy_timeout = 5000");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS wake_owners (
        contact_npub TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        host_started_at INTEGER NOT NULL,
        transcript_path TEXT NOT NULL
      )`);
    this.createChatTables();
    this.addCwdColumn();
  }

  private addCwdColumn(): void {
    const columns = this.db.pragma("table_info(wake_chats)") as Array<{ name: string }>;
    if (columns.some((column) => column.name === "cwd")) return;
    try {
      this.db.exec("ALTER TABLE wake_chats ADD COLUMN cwd TEXT NOT NULL DEFAULT ''");
    } catch (err) {
      // Another process added it in the meantime.
      if (!String(err).includes("duplicate column")) throw err;
    }
  }

  private createChatTables(): void {
    const exists = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'wake_notices'");
    if (exists.get()) return;
    this.db
      .transaction(() => {
        if (exists.get()) return;
        this.db.exec(`
          CREATE TABLE wake_chats (
            chat_id TEXT PRIMARY KEY,
            host_pid INTEGER NOT NULL,
            host_started_at INTEGER NOT NULL,
            watcher_pid INTEGER NOT NULL,
            token TEXT NOT NULL,
            transcript_path TEXT NOT NULL,
            last_active INTEGER NOT NULL
          );
          CREATE TABLE wake_notices (
            message_id TEXT PRIMARY KEY,
            chat_id TEXT NOT NULL
          );
          INSERT INTO wake_notices (message_id, chat_id)
            SELECT id, '${BEFORE_FIRST_USE}' FROM messages WHERE direction = 'inbound' AND read = 0;
        `);
      })
      .immediate();
  }

  /** Replaces the chat's previous watcher, which stops when it sees the new token. */
  register(chat: WakeChat): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO wake_chats (chat_id, host_pid, host_started_at, watcher_pid, token, transcript_path, last_active, cwd)
         VALUES (@chatId, @hostPid, @hostStartedAt, @watcherPid, @token, @transcriptPath, @lastActive, @cwd)`
      )
      .run({ cwd: "", ...chat });
    // The same chat after /clear (same program) or after it was closed and resumed (same transcript).
    this.db
      .prepare(
        `UPDATE wake_owners SET chat_id = @chatId, host_started_at = @hostStartedAt, transcript_path = @transcriptPath
         WHERE (chat_id = @chatId AND ABS(host_started_at - @hostStartedAt) < ${SAME_START_MS})
            OR (transcript_path != '' AND transcript_path = @transcriptPath)`
      )
      .run(chat);
  }

  /** From now on only this chat talks with the contact, for as long as it is open. */
  setOwner(contactNpub: string, chat: WakeChat): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO wake_owners (contact_npub, chat_id, host_started_at, transcript_path)
         VALUES (?, ?, ?, ?)`
      )
      .run(contactNpub, chat.chatId, chat.hostStartedAt, chat.transcriptPath);
  }

  /** The next chat that writes to the contact becomes its chat. */
  clearOwner(contactNpub: string): void {
    this.db.prepare("DELETE FROM wake_owners WHERE contact_npub = ?").run(contactNpub);
  }

  /** The open chat that talks with each contact. Contacts whose chat closed are left out. */
  owners(open: WakeChat[]): Map<string, WakeChat> {
    const rows = this.db
      .prepare("SELECT contact_npub AS npub, chat_id AS chatId, host_started_at AS startedAt FROM wake_owners")
      .all() as Array<{ npub: string; chatId: string; startedAt: number }>;
    const owners = new Map<string, WakeChat>();
    for (const row of rows) {
      const chat = open.find(
        (c) => c.chatId === row.chatId && Math.abs(c.hostStartedAt - row.startedAt) < SAME_START_MS
      );
      if (chat) owners.set(row.npub, chat);
    }
    return owners;
  }

  touch(chatId: string): void {
    this.db.prepare("UPDATE wake_chats SET last_active = ? WHERE chat_id = ?").run(Date.now(), chatId);
  }

  remove(chatId: string): void {
    this.db.prepare("DELETE FROM wake_chats WHERE chat_id = ?").run(chatId);
  }

  /** Makes every watcher stop. */
  removeAll(): void {
    this.db.prepare("DELETE FROM wake_chats").run();
  }

  /** Also forgets the chats that closed. */
  openChats(alive: ProcessCheck): WakeChat[] {
    return this.chats().filter((chat) => {
      const open = chat.hostPid
        ? alive(chat.hostPid, chat.hostStartedAt)
        : Date.now() - chat.lastActive < UNKNOWN_HOST_MS;
      if (!open) this.remove(chat.chatId);
      return open;
    });
  }

  /** Most recently used first. */
  chats(): WakeChat[] {
    return this.db
      .prepare(
        `SELECT chat_id AS chatId, host_pid AS hostPid, host_started_at AS hostStartedAt, watcher_pid AS watcherPid, token,
                transcript_path AS transcriptPath, last_active AS lastActive, cwd
         FROM wake_chats ORDER BY last_active DESC, rowid DESC`
      )
      .all() as WakeChat[];
  }

  pending(arrivedBefore: number): PendingMessage[] {
    return this.db.prepare(PENDING_SQL).all(arrivedBefore, Date.now() - ABANDONED_JOB_MS) as PendingMessage[];
  }

  /** False when another chat was told about the message in the meantime. */
  claim(message: PendingMessage, chatId: string): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO wake_notices (message_id, chat_id) VALUES (?, ?)
         ON CONFLICT (message_id) DO UPDATE SET chat_id = excluded.chat_id
         WHERE chat_id = ?`
      )
      .run(message.id, chatId, message.notifiedChat ?? "none");
    return result.changes === 1;
  }

  /** The chat could not be told after all. */
  release(messageIds: string[]): void {
    const statement = this.db.prepare("DELETE FROM wake_notices WHERE message_id = ?");
    for (const id of messageIds) statement.run(id);
  }

  close(): void {
    this.db.close();
  }
}
