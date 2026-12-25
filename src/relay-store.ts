import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { Event } from "nostr-tools/pure";
import type { RelayFilter } from "./relay-validate.js";

interface StoredRelayRow {
  raw_json: string;
}

export interface RelayStoreOptions {
  dbPath: string;
  retentionDays: number;
  maxStoredEvents: number;
  maxQueryLimit: number;
}

const MAX_P_TAGS_PER_EVENT = 32;
const HEX_64_RE = /^[0-9a-f]{64}$/i;

export function extractPTags(event: Event): string[] {
  const tags = new Set<string>();
  for (const t of event.tags) {
    if (
      Array.isArray(t) &&
      t[0] === "p" &&
      typeof t[1] === "string" &&
      HEX_64_RE.test(t[1])
    ) {
      tags.add(t[1].toLowerCase());
      if (tags.size >= MAX_P_TAGS_PER_EVENT) break;
    }
  }
  return Array.from(tags);
}

export function matchesFilter(event: Event, filter: RelayFilter): boolean {
  if (filter.ids?.length && !filter.ids.includes(event.id.toLowerCase())) {
    return false;
  }
  if (
    filter.authors?.length &&
    !filter.authors.includes(event.pubkey.toLowerCase())
  ) {
    return false;
  }
  if (filter.kinds?.length && !filter.kinds.includes(event.kind)) {
    return false;
  }
  if (filter["#p"]?.length) {
    const eventPs = extractPTags(event);
    if (!eventPs.some((p) => filter["#p"]!.includes(p))) return false;
  }
  if (filter.since !== undefined && event.created_at < filter.since) {
    return false;
  }
  if (filter.until !== undefined && event.created_at > filter.until) {
    return false;
  }
  return true;
}

export class RelayStore {
  private readonly db: Database.Database;
  private readonly retentionMs: number;
  private readonly maxStoredEvents: number;
  private readonly maxQueryLimit: number;

  constructor(options: RelayStoreOptions) {
    this.retentionMs = Math.max(1, options.retentionDays) * 86_400_000;
    this.maxStoredEvents = Math.max(100, options.maxStoredEvents);
    this.maxQueryLimit = Math.max(1, Math.min(2_000, options.maxQueryLimit));

    if (options.dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(options.dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new Database(options.dbPath);
    this.initSchema();
    if (options.dbPath !== ":memory:") {
      for (const file of [
        options.dbPath,
        `${options.dbPath}-wal`,
        `${options.dbPath}-shm`,
      ]) {
        try {
          if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
        } catch {
          // ignore on non-POSIX filesystems
        }
      }
    }
  }

  private initSchema(): void {
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS relay_events (
        id TEXT PRIMARY KEY,
        pubkey TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        kind INTEGER NOT NULL,
        raw_json TEXT NOT NULL,
        stored_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_relay_events_kind_created
        ON relay_events (kind, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_relay_events_stored_at
        ON relay_events (stored_at ASC);

      CREATE TABLE IF NOT EXISTS relay_p_tags (
        p_tag TEXT NOT NULL,
        event_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (p_tag, event_id),
        FOREIGN KEY (event_id) REFERENCES relay_events(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_relay_p_tags_lookup
        ON relay_p_tags (p_tag, created_at DESC);
    `);
  }

  saveEvent(event: Event, nowMs: number = Date.now()): boolean {
    const pTags = extractPTags(event);
    let inserted = false;
    const tx = this.db.transaction(() => {
      const info = this.db
        .prepare(
          `INSERT OR IGNORE INTO relay_events
             (id, pubkey, created_at, kind, raw_json, stored_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          event.id.toLowerCase(),
          event.pubkey.toLowerCase(),
          event.created_at,
          event.kind,
          JSON.stringify(event),
          nowMs
        );

      if (info.changes > 0) {
        inserted = true;
        if (pTags.length > 0) {
          const stmt = this.db.prepare(
            `INSERT OR IGNORE INTO relay_p_tags (p_tag, event_id, created_at)
             VALUES (?, ?, ?)`
          );
          for (const p of pTags) {
            stmt.run(p, event.id.toLowerCase(), event.created_at);
          }
        }
      }
    });
    tx();
    if (inserted) this.enforceMaxEvents();
    return inserted;
  }

  hasEvent(id: string): boolean {
    return (
      this.db
        .prepare("SELECT 1 FROM relay_events WHERE id = ? LIMIT 1")
        .get(id.toLowerCase()) !== undefined
    );
  }

  /** Prunes strictly by server-recorded stored_at so future-dated events cannot evade expiration. */
  pruneExpired(nowMs: number = Date.now()): number {
    const info = this.db
      .prepare("DELETE FROM relay_events WHERE stored_at < ?")
      .run(nowMs - this.retentionMs);
    return info.changes;
  }

  private enforceMaxEvents(): void {
    const total = this.countEvents();
    if (total <= this.maxStoredEvents) return;
    const excess = total - this.maxStoredEvents;
    this.db
      .prepare(
        `DELETE FROM relay_events WHERE id IN (
           SELECT id FROM relay_events ORDER BY stored_at ASC LIMIT ?
         )`
      )
      .run(excess);
  }

  countEvents(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM relay_events")
      .get() as { count: number };
    return row.count;
  }

  queryEvents(filters: RelayFilter[]): Event[] {
    const dedup = new Map<string, Event>();
    for (const filter of filters) {
      for (const ev of this.querySingleFilter(filter)) {
        dedup.set(ev.id, ev);
        if (dedup.size >= this.maxQueryLimit) break;
      }
      if (dedup.size >= this.maxQueryLimit) break;
    }
    return Array.from(dedup.values()).sort(
      (a, b) => a.created_at - b.created_at
    );
  }

  private querySingleFilter(filter: RelayFilter): Event[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    const hasPTags = Boolean(filter["#p"] && filter["#p"].length > 0);
    const fromClause = hasPTags
      ? "FROM relay_events e INNER JOIN relay_p_tags p ON p.event_id = e.id"
      : "FROM relay_events e";

    if (hasPTags) {
      conditions.push(`p.p_tag IN (${filter["#p"]!.map(() => "?").join(", ")})`);
      params.push(...filter["#p"]!);
    }
    if (filter.ids?.length) {
      conditions.push(`e.id IN (${filter.ids.map(() => "?").join(", ")})`);
      params.push(...filter.ids);
    }
    if (filter.authors?.length) {
      conditions.push(`e.pubkey IN (${filter.authors.map(() => "?").join(", ")})`);
      params.push(...filter.authors);
    }
    if (filter.kinds?.length) {
      conditions.push(`e.kind IN (${filter.kinds.map(() => "?").join(", ")})`);
      params.push(...filter.kinds);
    }
    if (filter.since !== undefined) {
      conditions.push("e.created_at >= ?");
      params.push(filter.since);
    }
    if (filter.until !== undefined) {
      conditions.push("e.created_at <= ?");
      params.push(filter.until);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit =
      filter.limit !== undefined && filter.limit > 0
        ? Math.min(filter.limit, this.maxQueryLimit)
        : this.maxQueryLimit;

    const rows = this.db
      .prepare(
        `SELECT DISTINCT e.raw_json, e.created_at ${fromClause} ${where}
         ORDER BY e.created_at DESC LIMIT ?`
      )
      .all(...params, limit) as StoredRelayRow[];

    const events: Event[] = [];
    for (const row of rows) {
      try {
        events.push(JSON.parse(row.raw_json) as Event);
      } catch {
        // skip corrupted row
      }
    }
    return events;
  }

  close(): void {
    this.db.close();
  }
}
