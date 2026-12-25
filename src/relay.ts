import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Database from "better-sqlite3";
import { verifyEvent, type Event } from "nostr-tools/pure";
import { WebSocketServer, type WebSocket } from "ws";
import { decodeNpub } from "./identity.js";
import { AGENT_MESSAGE_KIND, AGENT_PAIR_KIND } from "./nostr.js";
import { isPayloadOversized, MAX_CIPHERTEXT_BYTES } from "./security.js";

export interface RelayFilter {
  ids?: string[];
  authors?: string[];
  kinds?: number[];
  "#p"?: string[];
  since?: number;
  until?: number;
  limit?: number;
}

export interface AgentMeshRelayOptions {
  host?: string;
  port?: number;
  dbPath?: string;
  /** Optional list of allowed npubs (or 64-char hex pubkeys). Empty = allow any signed AgentMesh event. */
  allowedPubkeys?: string[];
  /** Optional shared bearer/query token required on WebSocket upgrade (`?token=...` or `Authorization: Bearer ...`). */
  authToken?: string;
  /** Allowed Nostr event kinds. Defaults to AgentMesh messaging (4414) + pairing (4415). */
  allowedKinds?: number[];
  /** Allow all Nostr event kinds instead of restricting to AgentMesh kinds. */
  allKinds?: boolean;
  /** Retention window in days for stored events (default 30). */
  retentionDays?: number;
  /** Max events returned per REQ filter (default 500). */
  maxQueryLimit?: number;
  onLog?: (line: string) => void;
}

export interface AgentMeshRelayHandle {
  url: string;
  httpUrl: string;
  host: string;
  port: number;
  dbPath: string;
  getStats: () => {
    clients: number;
    subscriptions: number;
    storedEvents: number;
    uptimeSec: number;
  };
  close: () => Promise<void>;
}

interface StoredRelayRow {
  raw_json: string;
}

function normalizePubkey(input: string): string {
  const trimmed = input.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return decodeNpub(trimmed);
}

function extractPTags(event: Event): string[] {
  return event.tags
    .filter((t) => Array.isArray(t) && t[0] === "p" && typeof t[1] === "string")
    .map((t) => t[1]!.toLowerCase());
}

function matchesFilter(event: Event, filter: RelayFilter): boolean {
  if (Array.isArray(filter.ids) && filter.ids.length > 0) {
    if (!filter.ids.includes(event.id)) return false;
  }
  if (Array.isArray(filter.authors) && filter.authors.length > 0) {
    const pub = event.pubkey.toLowerCase();
    if (!filter.authors.some((a) => a.toLowerCase() === pub)) return false;
  }
  if (Array.isArray(filter.kinds) && filter.kinds.length > 0) {
    if (!filter.kinds.includes(event.kind)) return false;
  }
  if (Array.isArray(filter["#p"]) && filter["#p"].length > 0) {
    const wanted = new Set(filter["#p"].map((p) => p.toLowerCase()));
    const eventPs = extractPTags(event);
    if (!eventPs.some((p) => wanted.has(p))) return false;
  }
  if (typeof filter.since === "number" && event.created_at < filter.since) {
    return false;
  }
  if (typeof filter.until === "number" && event.created_at > filter.until) {
    return false;
  }
  return true;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

export async function startPrivateRelay(
  options: AgentMeshRelayOptions = {}
): Promise<AgentMeshRelayHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 7777;
  const dbPath = options.dbPath ?? ":memory:";
  const retentionDays = Math.max(1, options.retentionDays ?? 30);
  const maxQueryLimit = Math.max(1, Math.min(2_000, options.maxQueryLimit ?? 500));
  const allowedKinds = options.allKinds
    ? null
    : new Set(options.allowedKinds ?? [AGENT_MESSAGE_KIND, AGENT_PAIR_KIND]);
  const allowedPubkeys = new Set(
    (options.allowedPubkeys ?? [])
      .map((p) => p.trim())
      .filter(Boolean)
      .map(normalizePubkey)
  );
  const authToken = options.authToken?.trim() || undefined;
  const log = options.onLog ?? (() => {});

  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  }

  const db = new Database(dbPath);
  if (dbPath !== ":memory:") {
    try {
      fs.chmodSync(dbPath, 0o600);
    } catch {
      // ignore on platforms without POSIX chmod
    }
  }
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS relay_events (
      id TEXT PRIMARY KEY,
      pubkey TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      kind INTEGER NOT NULL,
      p_tags TEXT NOT NULL,
      raw_json TEXT NOT NULL,
      stored_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_relay_events_kind_created
      ON relay_events (kind, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_relay_events_created
      ON relay_events (created_at DESC);
  `);

  const pruneExpired = (): void => {
    const cutoffSec = Math.floor(Date.now() / 1000) - retentionDays * 86_400;
    db.prepare("DELETE FROM relay_events WHERE created_at < ?").run(cutoffSec);
  };
  pruneExpired();
  const pruneTimer = setInterval(pruneExpired, 60 * 60 * 1000);
  pruneTimer.unref?.();

  const insertEventStmt = db.prepare(`
    INSERT OR IGNORE INTO relay_events (id, pubkey, created_at, kind, p_tags, raw_json, stored_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const countEventsStmt = db.prepare(
    "SELECT COUNT(*) AS count FROM relay_events"
  );

  // Per-client subscription map: ws -> Map<subId, RelayFilter[]>
  const clientSubs = new Map<WebSocket, Map<string, RelayFilter[]>>();
  const startedAt = Date.now();

  const queryStoredEvents = (filters: RelayFilter[]): Event[] => {
    const dedup = new Map<string, Event>();

    for (const filter of filters) {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (Array.isArray(filter.ids) && filter.ids.length > 0) {
        const placeholders = filter.ids.map(() => "?").join(", ");
        conditions.push(`id IN (${placeholders})`);
        params.push(...filter.ids);
      }
      if (Array.isArray(filter.authors) && filter.authors.length > 0) {
        const placeholders = filter.authors.map(() => "?").join(", ");
        conditions.push(`pubkey IN (${placeholders})`);
        params.push(...filter.authors.map((a) => a.toLowerCase()));
      }
      if (Array.isArray(filter.kinds) && filter.kinds.length > 0) {
        const placeholders = filter.kinds.map(() => "?").join(", ");
        conditions.push(`kind IN (${placeholders})`);
        params.push(...filter.kinds);
      }
      if (typeof filter.since === "number") {
        conditions.push("created_at >= ?");
        params.push(filter.since);
      }
      if (typeof filter.until === "number") {
        conditions.push("created_at <= ?");
        params.push(filter.until);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const limit =
        typeof filter.limit === "number" && filter.limit > 0
          ? Math.min(filter.limit, maxQueryLimit)
          : maxQueryLimit;

      // If filtering by #p we scan a larger bounded window in SQLite then match exact tags in JS
      const sqlLimit =
        Array.isArray(filter["#p"]) && filter["#p"].length > 0
          ? Math.max(limit * 4, 1_000)
          : limit;

      const rows = db
        .prepare(
          `SELECT raw_json FROM relay_events ${where} ORDER BY created_at DESC LIMIT ?`
        )
        .all(...params, sqlLimit) as StoredRelayRow[];

      let matchedCount = 0;
      for (const row of rows) {
        try {
          const ev = JSON.parse(row.raw_json) as Event;
          if (matchesFilter(ev, filter)) {
            dedup.set(ev.id, ev);
            matchedCount += 1;
            if (matchedCount >= limit) break;
          }
        } catch {
          // ignore malformed stored row
        }
      }
    }

    return Array.from(dedup.values()).sort(
      (a, b) => a.created_at - b.created_at
    );
  };

  const getStats = () => {
    let subscriptions = 0;
    for (const subs of clientSubs.values()) {
      subscriptions += subs.size;
    }
    const row = countEventsStmt.get() as { count: number };
    return {
      clients: clientSubs.size,
      subscriptions,
      storedEvents: row.count,
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    };
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (req.method === "GET" && reqUrl.pathname === "/health") {
      const stats = getStats();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          relay: "agentmesh-private-relay",
          restrictedToAllowlist: allowedPubkeys.size > 0,
          allowedPubkeyCount: allowedPubkeys.size,
          tokenProtected: Boolean(authToken),
          allowedKinds: allowedKinds ? Array.from(allowedKinds) : "all",
          ...stats,
        })
      );
      return;
    }

    // NIP-11 Relay Information Document
    if (
      req.method === "GET" &&
      (req.headers.accept ?? "").includes("application/nostr+json")
    ) {
      res.writeHead(200, {
        "Content-Type": "application/nostr+json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(
        JSON.stringify({
          name: "AgentMesh Private Relay",
          description:
            "Dedicated NIP-01 private Nostr relay for AgentMesh encrypted AI agent swarms.",
          supported_nips: [1, 11, 44],
          software: "agentmesh",
          limitation: {
            max_content_length: MAX_CIPHERTEXT_BYTES,
            auth_required: Boolean(authToken) || allowedPubkeys.size > 0,
          },
        })
      );
      return;
    }

    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("AgentMesh Private Nostr Relay — connect via WebSocket (ws:// or wss://)\n");
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024,
  });

  server.on("upgrade", (req, socket, head) => {
    if (authToken) {
      const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const qToken = reqUrl.searchParams.get("token");
      const authHeader = req.headers.authorization ?? "";
      const bearer = authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : "";
      if (qToken !== authToken && bearer !== authToken) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => {
    const subs = new Map<string, RelayFilter[]>();
    clientSubs.set(ws, subs);

    ws.on("message", (raw) => {
      let msg: unknown;
      try {
        msg = JSON.parse(raw.toString("utf-8"));
      } catch {
        sendJson(ws, ["NOTICE", "invalid: malformed JSON frame"]);
        return;
      }

      if (!Array.isArray(msg) || msg.length < 2) {
        sendJson(ws, ["NOTICE", "invalid: expected NIP-01 array"]);
        return;
      }

      const verb = msg[0];

      if (verb === "EVENT") {
        const event = msg[1] as Event | undefined;
        if (
          !event ||
          typeof event !== "object" ||
          typeof event.id !== "string" ||
          typeof event.pubkey !== "string" ||
          typeof event.content !== "string"
        ) {
          sendJson(ws, ["NOTICE", "invalid: malformed EVENT object"]);
          return;
        }

        if (isPayloadOversized(event.content)) {
          sendJson(ws, [
            "OK",
            event.id,
            false,
            `invalid: content exceeds ${MAX_CIPHERTEXT_BYTES} byte limit`,
          ]);
          return;
        }

        if (allowedKinds && !allowedKinds.has(event.kind)) {
          sendJson(ws, [
            "OK",
            event.id,
            false,
            `blocked: kind ${event.kind} is not enabled on this AgentMesh relay`,
          ]);
          return;
        }

        if (!verifyEvent(event)) {
          sendJson(ws, ["OK", event.id, false, "invalid: bad event signature"]);
          return;
        }

        if (
          allowedPubkeys.size > 0 &&
          !allowedPubkeys.has(event.pubkey.toLowerCase())
        ) {
          sendJson(ws, [
            "OK",
            event.id,
            false,
            "restricted: sender pubkey is not on this private relay allowlist",
          ]);
          return;
        }

        const pTags = extractPTags(event);
        insertEventStmt.run(
          event.id,
          event.pubkey.toLowerCase(),
          event.created_at,
          event.kind,
          JSON.stringify(pTags),
          JSON.stringify(event),
          Date.now()
        );

        sendJson(ws, ["OK", event.id, true, ""]);

        // Fan out immediately to all matching subscriptions across connected clients
        for (const [peerWs, peerSubs] of clientSubs.entries()) {
          if (peerWs.readyState !== 1) continue;
          for (const [subId, filters] of peerSubs.entries()) {
            if (filters.some((f) => matchesFilter(event, f))) {
              sendJson(peerWs, ["EVENT", subId, event]);
            }
          }
        }
        return;
      }

      if (verb === "REQ") {
        const subId = String(msg[1]);
        const filters = msg
          .slice(2)
          .filter((f): f is RelayFilter => Boolean(f && typeof f === "object"));
        if (filters.length === 0) {
          sendJson(ws, ["NOTICE", "invalid: REQ requires at least one filter"]);
          return;
        }
        subs.set(subId, filters);

        const stored = queryStoredEvents(filters);
        for (const ev of stored) {
          sendJson(ws, ["EVENT", subId, ev]);
        }
        sendJson(ws, ["EOSE", subId]);
        return;
      }

      if (verb === "CLOSE") {
        const subId = String(msg[1]);
        subs.delete(subId);
        return;
      }

      sendJson(ws, ["NOTICE", `unsupported verb: ${String(verb)}`]);
    });

    ws.on("close", () => {
      clientSubs.delete(ws);
    });

    ws.on("error", () => {
      clientSubs.delete(ws);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort =
    typeof addr === "object" && addr ? addr.port : requestedPort;
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  const url = `ws://${displayHost}:${actualPort}`;
  const httpUrl = `http://${displayHost}:${actualPort}`;

  log(
    `AgentMesh private relay listening on ${url} (db=${dbPath}, allowlist=${allowedPubkeys.size || "open"}, token=${authToken ? "yes" : "no"})`
  );

  let closed = false;
  return {
    url,
    httpUrl,
    host,
    port: actualPort,
    dbPath,
    getStats,
    close: async () => {
      if (closed) return;
      closed = true;
      clearInterval(pruneTimer);
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      clientSubs.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
