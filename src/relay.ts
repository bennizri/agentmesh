import http from "node:http";
import { WebSocketServer } from "ws";
import { AGENT_MESSAGE_KIND, AGENT_PAIR_KIND } from "./nostr.js";
import {
  checkUpgradeAuth,
  computeStats,
  handleHttpRequest,
  handleWsFrame,
  sendJson,
  type RelayRuntime,
} from "./relay-protocol.js";
import { RelayStore } from "./relay-store.js";
import {
  normalizePubkey,
  safeParseRequestUrl,
  type RelayFilter,
} from "./relay-validate.js";
import { PeerRateLimiter } from "./security.js";

export type { RelayFilter } from "./relay-validate.js";

export interface AgentMeshRelayOptions {
  host?: string;
  port?: number;
  dbPath?: string;
  /** Restricts which npubs/hex pubkeys may PUBLISH events. Combine with authToken for read privacy. */
  allowedPubkeys?: string[];
  /** Shared token required on WebSocket upgrade (?token=... or Authorization: Bearer ...). */
  authToken?: string;
  allowedKinds?: number[];
  allKinds?: boolean;
  retentionDays?: number;
  maxQueryLimit?: number;
  maxClients?: number;
  maxSubsPerClient?: number;
  maxEventsPerMinute?: number;
  maxReqsPerMinute?: number;
  maxStoredEvents?: number;
  onLog?: (line: string) => void;
}

export interface AgentMeshRelayHandle {
  url: string;
  httpUrl: string;
  host: string;
  port: number;
  dbPath: string;
  pruneNow: (nowMs?: number) => number;
  getStats: () => {
    clients: number;
    subscriptions: number;
    storedEvents: number;
    uptimeSec: number;
  };
  close: () => Promise<void>;
}

function buildRuntime(options: AgentMeshRelayOptions, store: RelayStore): RelayRuntime {
  return {
    store,
    allowedKinds: options.allKinds
      ? null
      : new Set(options.allowedKinds ?? [AGENT_MESSAGE_KIND, AGENT_PAIR_KIND]),
    allowedPubkeys: new Set(
      (options.allowedPubkeys ?? [])
        .map((p) => p.trim())
        .filter(Boolean)
        .map(normalizePubkey)
    ),
    authToken: options.authToken?.trim() || undefined,
    maxClients: Math.max(1, options.maxClients ?? 100),
    maxSubsPerClient: Math.max(1, options.maxSubsPerClient ?? 32),
    maxEventsPerMinute: Math.max(1, options.maxEventsPerMinute ?? 120),
    maxReqsPerMinute: Math.max(1, options.maxReqsPerMinute ?? 120),
    rateLimiter: new PeerRateLimiter(60_000),
    reqRateLimiter: new PeerRateLimiter(60_000),
    clientSubs: new Map(),
    startedAt: Date.now(),
  };
}

function attachUpgradeHandler(
  server: http.Server,
  wss: WebSocketServer,
  rt: RelayRuntime
): void {
  server.on("upgrade", (req, socket, head) => {
    try {
      const parsedUrl = safeParseRequestUrl(req.url);
      if (!parsedUrl) {
        socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
        socket.destroy();
        return;
      }
      if (!checkUpgradeAuth(req, parsedUrl, rt.authToken)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      if (rt.clientSubs.size >= rt.maxClients) {
        socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } catch {
      socket.destroy();
    }
  });
}

function attachWsHandlers(wss: WebSocketServer, rt: RelayRuntime): void {
  wss.on("connection", (ws, req) => {
    const subs = new Map<string, RelayFilter[]>();
    const clientKey = `ip:${req.socket.remoteAddress ?? "unknown"}`;
    rt.clientSubs.set(ws, subs);

    ws.on("message", (raw) => {
      try {
        handleWsFrame(rt, ws, subs, raw, clientKey);
      } catch {
        sendJson(ws, ["NOTICE", "error: internal frame handling failure"]);
      }
    });
    ws.on("close", () => rt.clientSubs.delete(ws));
    ws.on("error", () => rt.clientSubs.delete(ws));
  });
}

export async function startPrivateRelay(
  options: AgentMeshRelayOptions = {}
): Promise<AgentMeshRelayHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 7777;
  const dbPath = options.dbPath ?? ":memory:";

  const store = new RelayStore({
    dbPath,
    retentionDays: Math.max(1, options.retentionDays ?? 30),
    maxStoredEvents: options.maxStoredEvents ?? 50_000,
    maxQueryLimit: options.maxQueryLimit ?? 500,
  });
  store.pruneExpired();

  const rt = buildRuntime(options, store);
  const pruneTimer = setInterval(() => store.pruneExpired(), 60 * 60 * 1000);
  pruneTimer.unref?.();

  const server = http.createServer((req, res) => {
    try {
      handleHttpRequest(rt, req, res);
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  attachUpgradeHandler(server, wss, rt);
  attachWsHandlers(wss, rt);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  const url = `ws://${displayHost}:${actualPort}`;
  const httpUrl = `http://${displayHost}:${actualPort}`;
  options.onLog?.(`AgentMesh private relay listening on ${url}`);

  let closed = false;
  return {
    url,
    httpUrl,
    host,
    port: actualPort,
    dbPath,
    pruneNow: (nowMs?: number) => store.pruneExpired(nowMs),
    getStats: () => computeStats(rt),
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
      rt.clientSubs.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    },
  };
}
