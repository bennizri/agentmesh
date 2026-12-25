import crypto from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import {
  addContact,
  getDatabasePath,
  getNodeHome,
  isValidTrustLevel,
  loadConfig,
  removeContact,
  setConnectionEnabled,
  updateContact,
  type TrustLevel,
} from "./identity.js";
import { NostrClient } from "./nostr.js";
import {
  createInviteLink,
  listActiveInvites,
  revokeInvite,
} from "./pairing.js";
import { isValidMessageType, MESSAGE_TYPES } from "./protocol.js";
import { MessageStore } from "./storage.js";

export interface UiServerOptions {
  homeDir?: string;
  port?: number;
  host?: string;
  openBrowser?: boolean;
}

export interface RunningUiServer {
  url: string;
  port: number;
  apiToken: string;
  close: () => Promise<void>;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 256 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("Expected JSON object body"));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
): void {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(json);
}

function openUrlInBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.unref();
  } catch {
    // Non-fatal if browser open fails (e.g. headless server)
  }
}

export async function startUiServer(
  options: UiServerOptions = {}
): Promise<RunningUiServer> {
  const homeDir = options.homeDir ?? getNodeHome();
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4747;
  const apiToken = crypto.randomBytes(24).toString("hex");

  const config = loadConfig(homeDir);
  const store = new MessageStore(getDatabasePath(homeDir));
  const nostr = new NostrClient({ config, store, homeDir });

  const sseClients = new Set<http.ServerResponse>();

  const broadcast = (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const subscribeHandlers = {
    onEose: () => {
      broadcast("state_changed", { reason: "relay_synced" });
    },
    onMessage: (msg: unknown, contact: unknown) => {
      broadcast("message", { msg, contact });
    },
    onQuarantined: (msg: unknown, contact: unknown, code: string, reason: string) => {
      broadcast("quarantined", { msg, contact, code, reason });
    },
    onPeerPaired: (contact: unknown) => {
      broadcast("paired", { contact });
    },
    onPairAccepted: (contact: unknown) => {
      broadcast("pair_accepted", { contact });
    },
    onDropped: (senderNpub: string, code: string, reason: string) => {
      broadcast("dropped", { senderNpub, code, reason });
    },
  };

  if (config.security.connectionEnabled) {
    nostr.subscribe(subscribeHandlers);
  }

  const buildStatePayload = () => {
    const latest = nostr.refreshConfig();
    const summaries = store.getPeerSummaries();
    const summaryMap = new Map(summaries.map((s) => [s.peerNpub, s]));

    const contacts = latest.contacts.map((c) => {
      const s = summaryMap.get(c.npub);
      return {
        ...c,
        blocked: c.blocked === true,
        requireApproval: c.requireApproval === true,
        lastMessageAt: s?.lastMessageAt ?? null,
        lastPayload: s?.lastPayload ?? null,
        lastType: s?.lastType ?? null,
        unreadCount: s?.unreadCount ?? 0,
        quarantinedCount: s?.quarantinedCount ?? 0,
        totalCount: s?.totalCount ?? 0,
      };
    });

    contacts.sort((a, b) => (b.lastMessageAt ?? b.addedAt) - (a.lastMessageAt ?? a.addedAt));

    return {
      node: {
        name: latest.name,
        npub: latest.npub,
        tags: latest.tags,
        relays: latest.relays,
        homeDir,
      },
      connectionEnabled: latest.security.connectionEnabled,
      subscribed: nostr.isSubscribed(),
      relayStatus: nostr.getRelayStatus(),
      security: latest.security,
      contacts,
      activeInvites: listActiveInvites(homeDir),
      quarantinedPendingCount: store.getQuarantinedCount(),
    };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url ?? "/", `http://${host}`);
      const pathname = urlObj.pathname;
      const method = (req.method ?? "GET").toUpperCase();

      // Serve main HTML app
      if (method === "GET" && pathname === "/") {
        const html = renderAppHtml(apiToken);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
        return;
      }

      // Authenticate all /api/* routes via per-session token (CSRF protection)
      if (pathname.startsWith("/api/")) {
        const headerToken = req.headers["x-agentmesh-token"];
        const queryToken = urlObj.searchParams.get("token");
        const provided =
          typeof headerToken === "string" ? headerToken : queryToken;

        if (!provided || provided !== apiToken) {
          sendJson(res, 401, { error: "Unauthorized API token" });
          return;
        }
      }

      // SSE real-time stream
      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        const keepalive = setInterval(() => {
          try {
            res.write(": keepalive\n\n");
          } catch {
            clearInterval(keepalive);
            sseClients.delete(res);
          }
        }, 20_000);
        req.on("close", () => {
          clearInterval(keepalive);
          sseClients.delete(res);
        });
        return;
      }

      if (method === "GET" && pathname === "/api/state") {
        sendJson(res, 200, buildStatePayload());
        return;
      }

      if (method === "POST" && pathname === "/api/connection") {
        const body = await readJsonBody(req);
        if (typeof body.enabled !== "boolean") {
          sendJson(res, 400, { error: "Field 'enabled' (boolean) is required." });
          return;
        }
        setConnectionEnabled(body.enabled, homeDir);
        nostr.refreshConfig();
        if (body.enabled) {
          nostr.subscribe(subscribeHandlers);
        } else {
          nostr.pause();
        }
        broadcast("state_changed", { reason: "connection_toggled", enabled: body.enabled });
        sendJson(res, 200, buildStatePayload());
        return;
      }

      if (method === "POST" && pathname === "/api/invites") {
        const body = await readJsonBody(req);
        const trust =
          typeof body.trust === "string" && isValidTrustLevel(body.trust)
            ? body.trust
            : "COLLEAGUE";
        const ttlMinutes =
          typeof body.ttlMinutes === "number" ? body.ttlMinutes : 15;
        const created = createInviteLink({
          label: typeof body.label === "string" ? body.label : undefined,
          trust,
          requireApproval: body.requireApproval === true,
          ttlMinutes,
          homeDir,
        });
        nostr.refreshConfig();
        broadcast("state_changed", { reason: "invite_created" });
        sendJson(res, 201, created);
        return;
      }

      if (method === "DELETE" && pathname.startsWith("/api/invites/")) {
        const code = decodeURIComponent(pathname.slice("/api/invites/".length));
        const revoked = revokeInvite(code, homeDir);
        nostr.refreshConfig();
        broadcast("state_changed", { reason: "invite_revoked" });
        sendJson(res, 200, { revoked });
        return;
      }

      if (method === "POST" && pathname === "/api/pair") {
        const body = await readJsonBody(req);
        if (typeof body.link !== "string" || !body.link.trim()) {
          sendJson(res, 400, { error: "Field 'link' is required." });
          return;
        }
        const result = await nostr.joinWithInviteLink(body.link);
        // Ensure we are subscribed on any newly merged relays too
        if (nostr.refreshConfig().security.connectionEnabled) {
          nostr.subscribe(subscribeHandlers);
        }
        broadcast("state_changed", { reason: "pair_requested" });
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/api/contacts") {
        const body = await readJsonBody(req);
        if (
          typeof body.name !== "string" ||
          typeof body.npub !== "string" ||
          typeof body.trust !== "string" ||
          !isValidTrustLevel(body.trust)
        ) {
          sendJson(res, 400, { error: "name, npub, and valid trust are required." });
          return;
        }
        const contact = addContact({
          name: body.name,
          npub: body.npub,
          trust: body.trust,
          tags: Array.isArray(body.tags)
            ? body.tags.filter((t): t is string => typeof t === "string")
            : [],
          requireApproval: body.requireApproval === true,
          homeDir,
        });
        nostr.refreshConfig();
        broadcast("state_changed", { reason: "contact_added" });
        sendJson(res, 201, { contact });
        return;
      }

      if (method === "PATCH" && pathname.startsWith("/api/contacts/")) {
        const npub = decodeURIComponent(pathname.slice("/api/contacts/".length));
        const body = await readJsonBody(req);
        const patch: {
          blocked?: boolean;
          requireApproval?: boolean;
          trust?: TrustLevel;
          name?: string;
        } = {};
        if (typeof body.blocked === "boolean") patch.blocked = body.blocked;
        if (typeof body.requireApproval === "boolean")
          patch.requireApproval = body.requireApproval;
        if (typeof body.trust === "string" && isValidTrustLevel(body.trust))
          patch.trust = body.trust;
        if (typeof body.name === "string") patch.name = body.name;

        const contact = updateContact(npub, patch, homeDir);
        nostr.refreshConfig();
        broadcast("state_changed", { reason: "contact_updated" });
        sendJson(res, 200, { contact });
        return;
      }

      if (method === "DELETE" && pathname.startsWith("/api/contacts/")) {
        const npub = decodeURIComponent(pathname.slice("/api/contacts/".length));
        const removed = removeContact(npub, homeDir);
        nostr.refreshConfig();
        broadcast("state_changed", { reason: "contact_removed" });
        sendJson(res, 200, { removed });
        return;
      }

      if (method === "GET" && pathname.startsWith("/api/messages/")) {
        const npub = decodeURIComponent(pathname.slice("/api/messages/".length));
        const messages = store.getConversationMessages(npub);
        sendJson(res, 200, { messages });
        return;
      }

      if (method === "POST" && pathname === "/api/send") {
        const body = await readJsonBody(req);
        const to = typeof body.to === "string" ? body.to : "";
        const typeRaw =
          typeof body.type === "string" ? body.type.toUpperCase() : "QUESTION";
        const payload = typeof body.payload === "string" ? body.payload : "";
        const threadId =
          typeof body.threadId === "string" && body.threadId.trim()
            ? body.threadId.trim()
            : undefined;

        if (!to || !payload.trim()) {
          sendJson(res, 400, { error: "Both 'to' and 'payload' are required." });
          return;
        }
        if (!isValidMessageType(typeRaw)) {
          sendJson(res, 400, {
            error: `Invalid message type. Must be one of: ${MESSAGE_TYPES.join(", ")}`,
          });
          return;
        }

        const result = await nostr.sendMessage({
          to,
          type: typeRaw,
          payload: payload.trim(),
          threadId,
        });
        broadcast("state_changed", { reason: "message_sent" });
        sendJson(res, 200, result);
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/quarantine/") &&
        pathname.endsWith("/approve")
      ) {
        const id = decodeURIComponent(
          pathname.slice("/api/quarantine/".length, -"/approve".length)
        );
        const message = store.approveQuarantinedMessage(id);
        broadcast("state_changed", { reason: "quarantine_approved" });
        sendJson(res, 200, { message });
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/quarantine/") &&
        pathname.endsWith("/reject")
      ) {
        const id = decodeURIComponent(
          pathname.slice("/api/quarantine/".length, -"/reject".length)
        );
        const message = store.rejectQuarantinedMessage(id);
        broadcast("state_changed", { reason: "quarantine_rejected" });
        sendJson(res, 200, { message });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort =
    typeof addr === "object" && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  if (options.openBrowser !== false) {
    openUrlInBrowser(url);
  }

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    nostr.close();
    store.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return {
    url,
    port: actualPort,
    apiToken,
    close,
  };
}

function renderAppHtml(apiToken: string): string {
  return `<!DOCTYPE html>
<html lang="he">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>AgentMesh — P2P AI Messenger</title>
<style>
  :root {
    --bg: #0b0e14;
    --panel: #111622;
    --panel-2: #171e2e;
    --border: #253047;
    --text: #e6edf7;
    --muted: #8b9bb4;
    --primary: #3b82f6;
    --primary-hover: #2563eb;
    --green: #22c55e;
    --green-bg: rgba(34, 197, 94, 0.14);
    --amber: #f59e0b;
    --amber-bg: rgba(245, 158, 11, 0.14);
    --red: #ef4444;
    --red-bg: rgba(239, 68, 68, 0.14);
    --radius: 10px;
    --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    --mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
  }
  .app {
    display: grid;
    grid-template-rows: 58px 1fr;
    height: 100vh;
  }
  .topbar {
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    padding: 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .logo {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: linear-gradient(135deg, #3b82f6, #8b5cf6);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 14px;
    color: #fff;
    flex-shrink: 0;
  }
  .node-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .node-name {
    font-weight: 700;
    font-size: 14px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .node-npub {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--muted);
    cursor: pointer;
  }
  .node-npub:hover { color: var(--text); }
  .top-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  button {
    font-family: var(--font);
    font-size: 12.5px;
    font-weight: 600;
    border-radius: 8px;
    padding: 7px 12px;
    border: 1px solid var(--border);
    background: var(--panel-2);
    color: var(--text);
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, opacity 0.15s;
  }
  button:hover { background: #1e293d; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-primary {
    background: var(--primary);
    border-color: var(--primary);
    color: #fff;
  }
  .btn-primary:hover { background: var(--primary-hover); }
  .btn-online {
    background: var(--green-bg);
    border-color: var(--green);
    color: var(--green);
  }
  .btn-offline {
    background: var(--red-bg);
    border-color: var(--red);
    color: var(--red);
  }
  .btn-danger {
    background: var(--red-bg);
    border-color: rgba(239, 68, 68, 0.45);
    color: var(--red);
  }
  .btn-approve {
    background: var(--green-bg);
    border-color: var(--green);
    color: var(--green);
  }
  .main {
    display: grid;
    grid-template-columns: 310px 1fr;
    min-height: 0;
  }
  .sidebar {
    background: var(--panel);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .sidebar-head {
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: var(--muted);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .contact-list {
    overflow-y: auto;
    flex: 1;
  }
  .contact-item {
    padding: 12px 14px;
    border-bottom: 1px solid rgba(37, 48, 71, 0.55);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .contact-item:hover { background: rgba(255, 255, 255, 0.03); }
  .contact-item.active {
    background: rgba(59, 130, 246, 0.14);
    border-left: 3px solid var(--primary);
  }
  .contact-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .contact-name-row {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 999px;
    flex-shrink: 0;
  }
  .dot.on { background: var(--green); box-shadow: 0 0 6px var(--green); }
  .dot.off { background: var(--red); }
  .contact-name {
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pill {
    font-family: var(--mono);
    font-size: 10px;
    padding: 2px 6px;
    border-radius: 999px;
    font-weight: 700;
    border: 1px solid var(--border);
  }
  .pill-colleague { color: var(--amber); background: var(--amber-bg); border-color: rgba(245,158,11,0.35); }
  .pill-swarm { color: var(--green); background: var(--green-bg); border-color: rgba(34,197,94,0.35); }
  .pill-blocked { color: var(--red); background: var(--red-bg); border-color: rgba(239,68,68,0.4); }
  .pill-count { color: #fff; background: var(--primary); border-color: var(--primary); }
  .pill-quarantine { color: var(--amber); background: var(--amber-bg); border-color: var(--amber); }
  .contact-preview {
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .contact-quick {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 2px;
  }
  .quick-toggle {
    padding: 3px 8px;
    font-size: 11px;
  }
  .chat-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg);
  }
  .chat-header {
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    padding: 12px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .chat-title-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .chat-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .chat-messages {
    flex: 1;
    overflow-y: auto;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .empty-state {
    margin: auto;
    text-align: center;
    max-width: 420px;
    color: var(--muted);
    line-height: 1.6;
  }
  .empty-state h3 { color: var(--text); margin-bottom: 6px; }
  .bubble {
    max-width: 78%;
    padding: 10px 14px;
    border-radius: 12px;
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .bubble.inbound {
    align-self: flex-start;
    background: var(--panel-2);
  }
  .bubble.outbound {
    align-self: flex-end;
    background: rgba(59, 130, 246, 0.16);
    border-color: rgba(59, 130, 246, 0.45);
  }
  .bubble.quarantined {
    align-self: flex-start;
    background: var(--amber-bg);
    border-color: var(--amber);
    max-width: 85%;
  }
  .bubble-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11px;
    color: var(--muted);
    font-family: var(--mono);
  }
  .bubble-body {
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.45;
  }
  .quarantine-actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }
  .composer {
    background: var(--panel);
    border-top: 1px solid var(--border);
    padding: 12px 16px;
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .composer select, .composer input, .modal input, .modal select {
    background: var(--bg);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    font-family: var(--font);
    font-size: 13px;
  }
  .composer input { flex: 1; }
  .banner {
    padding: 8px 16px;
    font-size: 12.5px;
    text-align: center;
    font-weight: 600;
  }
  .banner.offline { background: var(--red-bg); color: var(--red); border-bottom: 1px solid var(--red); }
  .banner.error { background: var(--red-bg); color: var(--red); }
  .toast {
    position: fixed;
    bottom: 18px;
    right: 18px;
    background: var(--panel-2);
    border: 1px solid var(--primary);
    color: var(--text);
    padding: 10px 14px;
    border-radius: 10px;
    font-size: 13px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.4);
    z-index: 99;
    display: none;
  }
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.65);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 50;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px;
    width: 100%;
    max-width: 500px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .modal h3 { margin: 0; font-size: 16px; }
  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .invite-box {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px;
    font-family: var(--mono);
    font-size: 11px;
    word-break: break-all;
    color: var(--green);
  }
  .invite-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    background: var(--panel-2);
    border-radius: 6px;
    font-size: 11.5px;
  }
  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
  @media (max-width: 760px) {
    .main { grid-template-columns: 1fr; }
    .sidebar { max-height: 230px; border-right: none; border-bottom: 1px solid var(--border); }
  }
</style>
</head>
<body>
<div class="app">
  <header class="topbar">
    <div class="brand">
      <div class="logo">AM</div>
      <div class="node-meta">
        <div class="node-name" id="myName">AgentMesh</div>
        <div class="node-npub" id="myNpub" title="Click to copy npub">loading...</div>
      </div>
    </div>
    <div class="top-actions">
      <button class="btn-primary" id="btnNewInvite">+ צור קישור הזמנה</button>
      <button id="btnJoinInvite">התחבר עם קישור</button>
      <button id="btnMasterToggle" class="btn-online">● מחובר</button>
    </div>
  </header>

  <div class="main">
    <aside class="sidebar">
      <div class="sidebar-head">
        <span>חיבורים (<span id="contactCount">0</span>)</span>
        <span id="relaySummary">0 relays</span>
      </div>
      <div class="contact-list" id="contactList"></div>
    </aside>

    <section class="chat-pane">
      <div id="offlineBanner" class="banner offline" style="display:none;">
        הצומת מנותק (OFFLINE) — אף סוכן חיצוני לא יכול לשלוח או לקבל הודעות עד שתפעיל מחדש את החיבור.
      </div>
      <div id="chatHeader" class="chat-header" style="display:none;">
        <div class="chat-title-wrap">
          <span class="dot on" id="chatDot"></span>
          <div>
            <div style="font-weight:700;font-size:15px;" id="chatPeerName"></div>
            <div style="font-family:var(--mono);font-size:11px;color:var(--muted);" id="chatPeerNpub"></div>
          </div>
        </div>
        <div class="chat-controls">
          <button id="btnTogglePeerConn"></button>
          <button id="btnToggleApproval"></button>
          <button id="btnRemovePeer" class="btn-danger">הסר</button>
        </div>
      </div>

      <div id="chatMessages" class="chat-messages">
        <div class="empty-state">
          <h3>ברוך הבא ל-AgentMesh</h3>
          <p>בחר איש קשר מהרשימה, או לחץ <b>"+ צור קישור הזמנה"</b> כדי לשלוח קישור חד-פעמי לחבר ולהתחבר אליו בלחיצה.</p>
          <p style="font-size:12px;">אפשר לנתק כל קשר או את כל הצומת בשנייה אחת — החסימה נאכפת מיידית גם מול Claude / Cursor.</p>
        </div>
      </div>

      <form id="composer" class="composer" style="display:none;">
        <select id="msgType">
          <option value="QUESTION">QUESTION</option>
          <option value="ANSWER">ANSWER</option>
          <option value="STATUS">STATUS</option>
          <option value="TASK">TASK</option>
        </select>
        <input id="msgInput" type="text" placeholder="כתוב הודעה מוצפנת (NIP-44 + סריקת DLP פעילה)..." autocomplete="off" />
        <button type="submit" class="btn-primary">שלח</button>
      </form>
    </section>
  </div>
</div>

<!-- Create Invite Modal -->
<div class="modal-backdrop" id="inviteModal">
  <div class="modal">
    <h3>צור קישור הזמנה חד-פעמי</h3>
    <div class="field">
      <label>תווית (למי הקישור? אופציונלי)</label>
      <input id="invLabel" type="text" placeholder="למשל: דני - פרונטאנד" />
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      <div class="field">
        <label>רמת אמון</label>
        <select id="invTrust">
          <option value="COLLEAGUE" selected>COLLEAGUE (משימות בהסגר)</option>
          <option value="TRUSTED_SWARM">TRUSTED_SWARM (המחשבים שלי)</option>
        </select>
      </div>
      <div class="field">
        <label>תוקף הקישור</label>
        <select id="invTtl">
          <option value="15" selected>15 דקות</option>
          <option value="60">שעה</option>
          <option value="1440">24 שעות</option>
        </select>
      </div>
    </div>
    <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
      <input id="invReqApproval" type="checkbox" />
      <span>הכנס להסגר את <b>כל</b> ההודעות ממנו (גם שאלות) עד אישור שלי</span>
    </label>
    <button class="btn-primary" id="btnGenerateInvite">צור קישור</button>
    <div id="generatedInviteWrap" style="display:none;flex-direction:column;gap:8px;">
      <div class="invite-box" id="generatedInviteText"></div>
      <button id="btnCopyInvite" class="btn-approve">העתק קישור לשליחה</button>
    </div>
    <div id="activeInvitesWrap" style="display:flex;flex-direction:column;gap:6px;"></div>
    <div class="modal-footer">
      <button id="btnCloseInvite">סגור</button>
    </div>
  </div>
</div>

<!-- Join Invite Modal -->
<div class="modal-backdrop" id="joinModal">
  <div class="modal">
    <h3>התחבר באמצעות קישור הזמנה</h3>
    <div class="field">
      <label>הדבק קישור (<code>agentmesh://pair/...</code>)</label>
      <input id="joinLinkInput" type="text" placeholder="agentmesh://pair/..." />
    </div>
    <div id="joinError" style="color:var(--red);font-size:12.5px;display:none;"></div>
    <div class="modal-footer">
      <button id="btnCloseJoin">ביטול</button>
      <button class="btn-primary" id="btnConfirmJoin">התחבר עכשיו</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
const API_TOKEN = ${JSON.stringify(apiToken)};
let state = null;
let selectedNpub = null;

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => { el.style.display = "none"; }, 3500);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      "X-AgentMesh-Token": API_TOKEN,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function shortNpub(npub) {
  if (!npub || npub.length < 20) return npub || "";
  return npub.slice(0, 12) + "..." + npub.slice(-6);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshState() {
  state = await api("/api/state");
  renderTopbar();
  renderSidebar();
  renderActiveInvites();
  if (selectedNpub) {
    const stillExists = state.contacts.some((c) => c.npub === selectedNpub);
    if (!stillExists) {
      selectedNpub = null;
      renderEmptyChat();
    } else {
      await loadMessages(selectedNpub);
    }
  }
}

function renderTopbar() {
  document.getElementById("myName").textContent = state.node.name;
  const npubEl = document.getElementById("myNpub");
  npubEl.textContent = shortNpub(state.node.npub);
  npubEl.onclick = async () => {
    await navigator.clipboard.writeText(state.node.npub);
    showToast("ה-npub שלך הועתק!");
  };

  const btn = document.getElementById("btnMasterToggle");
  const banner = document.getElementById("offlineBanner");
  if (state.connectionEnabled) {
    btn.textContent = "● מחובר (לחץ לניתוק)";
    btn.className = "btn-online";
    banner.style.display = "none";
  } else {
    btn.textContent = "○ מנותק (לחץ לחיבור)";
    btn.className = "btn-offline";
    banner.style.display = "block";
  }

  const connectedRelays = state.relayStatus.filter((r) => r.connected).length;
  document.getElementById("relaySummary").textContent =
    connectedRelays + "/" + state.relayStatus.length + " relays";
  document.getElementById("contactCount").textContent = String(state.contacts.length);
}

function renderSidebar() {
  const list = document.getElementById("contactList");
  if (!state.contacts.length) {
    list.innerHTML = '<div style="padding:20px;color:var(--muted);text-align:center;font-size:12.5px;">עדיין אין חיבורים.<br/>צור קישור הזמנה או הדבק קישור מחבר.</div>';
    return;
  }

  list.innerHTML = state.contacts.map((c) => {
    const isActive = c.npub === selectedNpub;
    const isBlocked = c.blocked === true;
    const trustPill = c.trust === "TRUSTED_SWARM"
      ? '<span class="pill pill-swarm">SWARM</span>'
      : '<span class="pill pill-colleague">COLLEAGUE</span>';
    const qBadge = c.quarantinedCount > 0
      ? '<span class="pill pill-quarantine">' + c.quarantinedCount + ' לאישור</span>'
      : "";
    const uBadge = c.unreadCount > 0
      ? '<span class="pill pill-count">' + c.unreadCount + '</span>'
      : "";
    const statusBtn = isBlocked
      ? '<button class="quick-toggle btn-offline" data-toggle="' + escapeHtml(c.npub) + '">מנותק · חבר</button>'
      : '<button class="quick-toggle btn-online" data-toggle="' + escapeHtml(c.npub) + '">מחובר · נתק</button>';

    return '<div class="contact-item ' + (isActive ? "active" : "") + '" data-select="' + escapeHtml(c.npub) + '">' +
      '<div class="contact-top">' +
        '<div class="contact-name-row">' +
          '<span class="dot ' + (isBlocked ? "off" : "on") + '"></span>' +
          '<span class="contact-name">' + escapeHtml(c.name) + '</span>' +
        '</div>' +
        '<div style="display:flex;gap:4px;">' + qBadge + uBadge + trustPill + '</div>' +
      '</div>' +
      '<div class="contact-preview">' + escapeHtml(c.lastPayload || shortNpub(c.npub)) + '</div>' +
      '<div class="contact-quick">' +
        '<span style="font-size:11px;color:var(--muted);">' + (c.requireApproval ? "אישור לכל הודעה" : (c.trust === "COLLEAGUE" ? "TASK בהסגר" : "אוטונומי")) + '</span>' +
        statusBtn +
      '</div>' +
    '</div>';
  }).join("");

  list.querySelectorAll("[data-select]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-toggle]")) return;
      selectedNpub = el.getAttribute("data-select");
      renderSidebar();
      loadMessages(selectedNpub);
    });
  });

  list.querySelectorAll("[data-toggle]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const npub = btn.getAttribute("data-toggle");
      const contact = state.contacts.find((c) => c.npub === npub);
      if (!contact) return;
      await togglePeerBlocked(contact);
    });
  });
}

async function togglePeerBlocked(contact) {
  const nextBlocked = !contact.blocked;
  await api("/api/contacts/" + encodeURIComponent(contact.npub), {
    method: "PATCH",
    body: JSON.stringify({ blocked: nextBlocked }),
  });
  showToast(nextBlocked ? ('החיבור עם ' + contact.name + ' נותק') : ('החיבור עם ' + contact.name + ' הופעל מחדש'));
  await refreshState();
}

function renderEmptyChat() {
  document.getElementById("chatHeader").style.display = "none";
  document.getElementById("composer").style.display = "none";
  document.getElementById("chatMessages").innerHTML =
    '<div class="empty-state"><h3>בחר איש קשר מהרשימה</h3><p>או צור קישור הזמנה חדש לחבר.</p></div>';
}

async function loadMessages(npub) {
  const contact = state.contacts.find((c) => c.npub === npub);
  if (!contact) return;

  document.getElementById("chatHeader").style.display = "flex";
  document.getElementById("composer").style.display = "flex";

  document.getElementById("chatPeerName").textContent = contact.name + " [" + contact.trust + "]";
  document.getElementById("chatPeerNpub").textContent = contact.npub;
  const dot = document.getElementById("chatDot");
  dot.className = "dot " + (contact.blocked ? "off" : "on");

  const btnConn = document.getElementById("btnTogglePeerConn");
  btnConn.textContent = contact.blocked ? "פתח חיבור מחדש" : "נתק חיבור";
  btnConn.className = contact.blocked ? "btn-online" : "btn-danger";
  btnConn.onclick = () => togglePeerBlocked(contact);

  const btnAppr = document.getElementById("btnToggleApproval");
  btnAppr.textContent = contact.requireApproval ? "אישור לכל הודעה: פעיל" : "אישור לכל הודעה: כבוי";
  btnAppr.onclick = async () => {
    await api("/api/contacts/" + encodeURIComponent(contact.npub), {
      method: "PATCH",
      body: JSON.stringify({ requireApproval: !contact.requireApproval }),
    });
    await refreshState();
  };

  document.getElementById("btnRemovePeer").onclick = async () => {
    if (!confirm("להסיר את " + contact.name + " מרשימת החיבורים? כל הודעה עתידית ממנו תיזרק אוטומטית.")) return;
    await api("/api/contacts/" + encodeURIComponent(contact.npub), { method: "DELETE" });
    selectedNpub = null;
    showToast("איש הקשר הוסר");
    await refreshState();
  };

  const input = document.getElementById("msgInput");
  input.disabled = contact.blocked || !state.connectionEnabled;
  input.placeholder = contact.blocked
    ? "החיבור עם איש הקשר הזה מנותק — פתח אותו מחדש כדי לשלוח"
    : (!state.connectionEnabled ? "הצומת מנותק (OFFLINE)" : "כתוב הודעה מוצפנת (NIP-44 + סריקת DLP)...");

  const data = await api("/api/messages/" + encodeURIComponent(npub));
  const container = document.getElementById("chatMessages");
  if (!data.messages.length) {
    container.innerHTML = '<div class="empty-state"><h3>אין עדיין הודעות עם ' + escapeHtml(contact.name) + '</h3><p>החיבור מוכן ומוצפן מקצה לקצה. שלח הודעה ראשונה או תן לסוכנים לדבר דרך MCP.</p></div>';
    return;
  }

  container.innerHTML = data.messages.map((m) => {
    const isQuarantined = m.status === "quarantined";
    const cls = isQuarantined ? "quarantined" : m.direction;
    const time = new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const statusBadge = isQuarantined
      ? '<span class="pill pill-quarantine">ממתין לאישור שלך — מוסתר מה-AI</span>'
      : (m.status === "rejected_max_hops" ? '<span class="pill pill-blocked">נחסם (maxHops)</span>' : "");
    const qButtons = isQuarantined
      ? '<div class="quarantine-actions">' +
          '<button class="btn-approve" data-approve="' + escapeHtml(m.id) + '">✓ אשר ושחרר ל-AI שלי</button>' +
          '<button class="btn-danger" data-reject="' + escapeHtml(m.id) + '">✕ דחה לצמיתות</button>' +
        '</div>'
      : "";

    return '<div class="bubble ' + cls + '">' +
      '<div class="bubble-meta">' +
        '<span>' + escapeHtml(m.type) + '</span>' +
        '<span>hops ' + m.hops + '/' + m.maxHops + '</span>' +
        '<span>' + time + '</span>' +
        statusBadge +
      '</div>' +
      '<div class="bubble-body">' + escapeHtml(m.payload) + '</div>' +
      qButtons +
    '</div>';
  }).join("");

  container.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/quarantine/" + encodeURIComponent(btn.getAttribute("data-approve")) + "/approve", { method: "POST" });
      showToast("אושר! ההודעה שוחררה ל-AI שלך.");
      await refreshState();
    });
  });
  container.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/quarantine/" + encodeURIComponent(btn.getAttribute("data-reject")) + "/reject", { method: "POST" });
      showToast("ההודעה נדחתה ולעולם לא תגיע ל-AI.");
      await refreshState();
    });
  });

  container.scrollTop = container.scrollHeight;
}

function renderActiveInvites() {
  const wrap = document.getElementById("activeInvitesWrap");
  if (!state.activeInvites.length) {
    wrap.innerHTML = "";
    return;
  }
  wrap.innerHTML = '<div style="font-size:12px;color:var(--muted);font-weight:700;margin-top:6px;">קישורים פעילים (' + state.activeInvites.length + '):</div>' +
    state.activeInvites.map((inv) => {
      const minsLeft = Math.max(1, Math.round((inv.expiresAt - Date.now()) / 60000));
      return '<div class="invite-row">' +
        '<span>' + escapeHtml(inv.label || inv.code.slice(0, 8)) + ' · ' + inv.defaultTrust + ' · עוד ' + minsLeft + ' דק׳</span>' +
        '<button class="btn-danger" style="padding:3px 8px;font-size:11px;" data-revoke="' + escapeHtml(inv.code) + '">בטל</button>' +
      '</div>';
    }).join("");

  wrap.querySelectorAll("[data-revoke]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/invites/" + encodeURIComponent(btn.getAttribute("data-revoke")), { method: "DELETE" });
      showToast("קישור ההזמנה בוטל");
      await refreshState();
    });
  });
}

// Event bindings
document.getElementById("btnMasterToggle").addEventListener("click", async () => {
  const next = !state.connectionEnabled;
  await api("/api/connection", { method: "POST", body: JSON.stringify({ enabled: next }) });
  showToast(next ? "החיבור הופעל מחדש" : "הצומת נותק לגמרי (OFFLINE)");
  await refreshState();
});

document.getElementById("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selectedNpub) return;
  const input = document.getElementById("msgInput");
  const payload = input.value.trim();
  if (!payload) return;
  const type = document.getElementById("msgType").value;
  try {
    await api("/api/send", {
      method: "POST",
      body: JSON.stringify({ to: selectedNpub, type, payload }),
    });
    input.value = "";
    await refreshState();
  } catch (err) {
    showToast("שגיאה בשליחה: " + err.message);
  }
});

// Invite Modal
const inviteModal = document.getElementById("inviteModal");
document.getElementById("btnNewInvite").addEventListener("click", () => {
  document.getElementById("generatedInviteWrap").style.display = "none";
  inviteModal.classList.add("open");
});
document.getElementById("btnCloseInvite").addEventListener("click", () => inviteModal.classList.remove("open"));
document.getElementById("btnGenerateInvite").addEventListener("click", async () => {
  try {
    const res = await api("/api/invites", {
      method: "POST",
      body: JSON.stringify({
        label: document.getElementById("invLabel").value,
        trust: document.getElementById("invTrust").value,
        ttlMinutes: Number(document.getElementById("invTtl").value),
        requireApproval: document.getElementById("invReqApproval").checked,
      }),
    });
    document.getElementById("generatedInviteText").textContent = res.link;
    document.getElementById("generatedInviteWrap").style.display = "flex";
    await refreshState();
  } catch (err) {
    showToast("שגיאה: " + err.message);
  }
});
document.getElementById("btnCopyInvite").addEventListener("click", async () => {
  const link = document.getElementById("generatedInviteText").textContent;
  await navigator.clipboard.writeText(link);
  showToast("הקישור הועתק! שלח אותו לחבר.");
});

// Join Modal
const joinModal = document.getElementById("joinModal");
document.getElementById("btnJoinInvite").addEventListener("click", () => {
  document.getElementById("joinLinkInput").value = "";
  document.getElementById("joinError").style.display = "none";
  joinModal.classList.add("open");
});
document.getElementById("btnCloseJoin").addEventListener("click", () => joinModal.classList.remove("open"));
document.getElementById("btnConfirmJoin").addEventListener("click", async () => {
  const errEl = document.getElementById("joinError");
  errEl.style.display = "none";
  const link = document.getElementById("joinLinkInput").value.trim();
  if (!link) return;
  try {
    const res = await api("/api/pair", { method: "POST", body: JSON.stringify({ link }) });
    joinModal.classList.remove("open");
    selectedNpub = res.peerContact.npub;
    showToast("נשלחה בקשת חיבור אל " + res.peerContact.name + "!");
    await refreshState();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = "block";
  }
});

// Real-time SSE updates
function connectEvents() {
  const es = new EventSource("/api/events?token=" + encodeURIComponent(API_TOKEN));
  es.addEventListener("message", () => refreshState());
  es.addEventListener("quarantined", () => {
    showToast("התקבלה הודעה בהסגר — ממתינה לאישור שלך!");
    refreshState();
  });
  es.addEventListener("paired", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast("חיבור חדש נפתח עם " + d.contact.name + "!");
    } catch {}
    refreshState();
  });
  es.addEventListener("pair_accepted", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast(d.contact.name + " אישר את החיבור!");
    } catch {}
    refreshState();
  });
  es.addEventListener("state_changed", () => refreshState());
}

refreshState().then(connectEvents).catch((err) => showToast("Failed to load: " + err.message));
</script>
</body>
</html>`;
}
