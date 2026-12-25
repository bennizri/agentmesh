import crypto from "node:crypto";
import type http from "node:http";
import { verifyEvent, type Event } from "nostr-tools/pure";
import type { WebSocket } from "ws";
import { matchesFilter, type RelayStore } from "./relay-store.js";
import {
  isFutureTimestamp,
  parseRelayFilter,
  safeParseRequestUrl,
  type RelayFilter,
} from "./relay-validate.js";
import {
  isPayloadOversized,
  MAX_CIPHERTEXT_BYTES,
  type PeerRateLimiter,
} from "./security.js";

export interface RelayRuntime {
  store: RelayStore;
  allowedKinds: Set<number> | null;
  allowedPubkeys: Set<string>;
  authToken?: string;
  maxClients: number;
  maxSubsPerClient: number;
  maxEventsPerMinute: number;
  maxReqsPerMinute: number;
  rateLimiter: PeerRateLimiter;
  reqRateLimiter: PeerRateLimiter;
  clientSubs: Map<WebSocket, Map<string, RelayFilter[]>>;
  startedAt: number;
}

export function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function checkUpgradeAuth(
  req: http.IncomingMessage,
  parsedUrl: URL,
  authToken: string | undefined
): boolean {
  if (!authToken) {
    // Prevent Cross-Site WebSocket Hijacking (CSWSH) from arbitrary browser tabs when no token is set
    const origin = req.headers.origin;
    if (origin) {
      try {
        const host = new URL(origin).hostname.toLowerCase();
        if (host !== "127.0.0.1" && host !== "localhost" && host !== "[::1]") {
          return false;
        }
      } catch {
        return false;
      }
    }
    return true;
  }
  const qToken = parsedUrl.searchParams.get("token") ?? "";
  const authHeader = req.headers.authorization ?? "";
  const bearer = authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  return (
    (qToken.length > 0 && timingSafeMatch(qToken, authToken)) ||
    (bearer.length > 0 && timingSafeMatch(bearer, authToken))
  );
}

export function computeStats(rt: RelayRuntime) {
  let subscriptions = 0;
  for (const subs of rt.clientSubs.values()) {
    subscriptions += subs.size;
  }
  return {
    clients: rt.clientSubs.size,
    subscriptions,
    storedEvents: rt.store.countEvents(),
    uptimeSec: Math.floor((Date.now() - rt.startedAt) / 1000),
  };
}

export function handleHttpRequest(
  rt: RelayRuntime,
  req: http.IncomingMessage,
  res: http.ServerResponse
): void {
  const parsedUrl = safeParseRequestUrl(req.url);
  if (!parsedUrl) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request\n");
    return;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/health") {
    sendHealthJson(rt, res);
    return;
  }
  if (
    req.method === "GET" &&
    (req.headers.accept ?? "").includes("application/nostr+json")
  ) {
    sendNip11Json(rt, res);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("AgentMesh Private Nostr Relay — connect via WebSocket\n");
}

function sendHealthJson(rt: RelayRuntime, res: http.ServerResponse): void {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(
    JSON.stringify({
      ok: true,
      relay: "agentmesh-private-relay",
      publishAllowlistCount: rt.allowedPubkeys.size,
      tokenProtected: Boolean(rt.authToken),
      allowedKinds: rt.allowedKinds ? Array.from(rt.allowedKinds) : "all",
      ...computeStats(rt),
    })
  );
}

function sendNip11Json(rt: RelayRuntime, res: http.ServerResponse): void {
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
        auth_required: Boolean(rt.authToken) || rt.allowedPubkeys.size > 0,
      },
    })
  );
}

function validateInboundEvent(
  rt: RelayRuntime,
  event: Event,
  clientKey: string
): string | null {
  if (isPayloadOversized(event.content)) {
    return `invalid: content exceeds ${MAX_CIPHERTEXT_BYTES} byte limit`;
  }
  if (rt.allowedKinds && !rt.allowedKinds.has(event.kind)) {
    return `blocked: kind ${event.kind} is not enabled on this AgentMesh relay`;
  }
  if (isFutureTimestamp(event.created_at)) {
    return "invalid: event created_at is too far in the future";
  }
  const rate = rt.rateLimiter.checkAndRecord(clientKey, rt.maxEventsPerMinute);
  if (!rate.allowed) {
    return `rate-limited: exceeded ${rate.limit} events/min`;
  }
  if (!verifyEvent(event)) {
    return "invalid: bad event signature";
  }
  if (
    rt.allowedPubkeys.size > 0 &&
    !rt.allowedPubkeys.has(event.pubkey.toLowerCase())
  ) {
    return "restricted: sender pubkey is not on this relay publish allowlist";
  }
  return null;
}

function handleEventVerb(
  rt: RelayRuntime,
  ws: WebSocket,
  rawEvent: unknown,
  clientKey: string
): void {
  const event = rawEvent as Event | undefined;
  if (
    !event ||
    typeof event !== "object" ||
    typeof event.id !== "string" ||
    typeof event.pubkey !== "string" ||
    typeof event.content !== "string" ||
    !Array.isArray(event.tags)
  ) {
    sendJson(ws, ["NOTICE", "invalid: malformed EVENT object"]);
    return;
  }

  const rejection = validateInboundEvent(rt, event, clientKey);
  if (rejection) {
    sendJson(ws, ["OK", event.id, false, rejection]);
    return;
  }

  const inserted = rt.store.saveEvent(event);
  sendJson(ws, ["OK", event.id, true, ""]);
  if (inserted) {
    broadcastToSubscribers(rt, event);
  }
}

function broadcastToSubscribers(rt: RelayRuntime, event: Event): void {
  for (const [peerWs, peerSubs] of rt.clientSubs.entries()) {
    if (peerWs.readyState !== 1) continue;
    for (const [subId, filters] of peerSubs.entries()) {
      if (filters.some((f) => matchesFilter(event, f))) {
        sendJson(peerWs, ["EVENT", subId, event]);
      }
    }
  }
}

function handleReqVerb(
  rt: RelayRuntime,
  ws: WebSocket,
  subs: Map<string, RelayFilter[]>,
  msg: unknown[],
  clientKey: string
): void {
  const rate = rt.reqRateLimiter.checkAndRecord(clientKey, rt.maxReqsPerMinute);
  if (!rate.allowed) {
    sendJson(ws, ["NOTICE", `rate-limited: exceeded ${rate.limit} REQ/min`]);
    return;
  }
  const subId = typeof msg[1] === "string" ? msg[1] : "";
  if (!subId || subId.length > 128) {
    sendJson(ws, ["NOTICE", "invalid: REQ requires a valid subscription id"]);
    return;
  }
  if (!subs.has(subId) && subs.size >= rt.maxSubsPerClient) {
    sendJson(ws, [
      "NOTICE",
      `restricted: max ${rt.maxSubsPerClient} subscriptions per client`,
    ]);
    return;
  }

  const rawFilters = msg.slice(2);
  if (rawFilters.length === 0 || rawFilters.length > 16) {
    sendJson(ws, ["NOTICE", "invalid: REQ requires 1-16 filter objects"]);
    return;
  }

  const filters: RelayFilter[] = [];
  for (const rawFilter of rawFilters) {
    const parsed = parseRelayFilter(rawFilter);
    if (!parsed.ok) {
      sendJson(ws, ["NOTICE", parsed.error]);
      return;
    }
    filters.push(parsed.filter);
  }

  subs.set(subId, filters);
  for (const ev of rt.store.queryEvents(filters)) {
    sendJson(ws, ["EVENT", subId, ev]);
  }
  sendJson(ws, ["EOSE", subId]);
}

export function handleWsFrame(
  rt: RelayRuntime,
  ws: WebSocket,
  subs: Map<string, RelayFilter[]>,
  raw: WebSocket.RawData,
  clientKey: string
): void {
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
    handleEventVerb(rt, ws, msg[1], clientKey);
  } else if (verb === "REQ") {
    handleReqVerb(rt, ws, subs, msg, clientKey);
  } else if (verb === "CLOSE") {
    if (typeof msg[1] === "string") subs.delete(msg[1]);
  } else {
    sendJson(ws, ["NOTICE", `unsupported verb: ${String(verb)}`]);
  }
}
