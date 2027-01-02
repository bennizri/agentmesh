import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import QRCode from "qrcode";

const require = createRequire(import.meta.url);
let cachedJsQrScript: string | null = null;
function getJsQrScript(): string {
  if (cachedJsQrScript !== null) return cachedJsQrScript;
  try {
    const resolved = require.resolve("jsqr/dist/jsQR.js");
    cachedJsQrScript = fs.readFileSync(resolved, "utf-8");
  } catch {
    cachedJsQrScript = "";
  }
  return cachedJsQrScript;
}
import {
  AutopilotEngine,
  isRecentEnoughToAnswer,
  type AutopilotResponder,
} from "./autopilot.js";
import {
  addContact,
  findContactByNpub,
  getConfigPath,
  getDatabasePath,
  getNodeHome,
  isValidAutopilotProvider,
  isValidTrustLevel,
  loadConfig,
  removeContact,
  setAutopilotEnabled,
  setConnectionEnabled,
  updateAutopilotConfig,
  updateContact,
  type AutopilotConfig,
  type Contact,
  type TrustLevel,
} from "./identity.js";
import { NostrClient } from "./nostr.js";
import { DraftEngine } from "./drafts/engine.js";
import { handleDraftRequest } from "./drafts/routes.js";
import { sendDesktopNotification } from "./notify.js";
import {
  createInviteLink,
  listActiveInvites,
  revokeInvite,
} from "./pairing.js";
import { isValidMessageType, MESSAGE_TYPES } from "./protocol.js";
import {
  describeProviderAccess,
  detectAvailableProviders,
  isAllowedUiApiKeyEnv,
  isSafeOpenAiBaseUrl,
} from "./providers.js";
import { approveAndRelay } from "./approvals.js";
import { maskRelayUrl } from "./relay-validate.js";
import { MessageStore, type StoredMessage } from "./storage.js";
import { listBoardTasks } from "./ui/board-tasks.js";
import { Speakers } from "./wake/speakers.js";
import { renderAppHtml } from "./ui-template.js";

export interface UiServerOptions {
  homeDir?: string;
  port?: number;
  host?: string;
  openBrowser?: boolean;
  notifications?: boolean;
  initialPeerNpub?: string;
  autopilotResponder?: AutopilotResponder;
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
  // Skip opening a browser on headless Linux servers
  if (
    process.platform === "linux" &&
    !process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY
  ) {
    return;
  }
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {
      // Ignore ENOENT if browser launcher binary is missing
    });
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
  const speakers = new Speakers(getDatabasePath(homeDir));
  const myNpubQrSvg = await QRCode.toString(config.npub, {
    type: "svg",
    margin: 2,
    width: 210,
    color: { dark: "#0f172a", light: "#ffffff" },
  });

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

  const notificationsEnabled =
    options.notifications ?? (requestedPort !== 0);

  const autopilot = new AutopilotEngine({
    nostr,
    store,
    responder: options.autopilotResponder,
    followReplyMode: true,
    onReplySent: (sent, original) => {
      broadcast("autopilot_replied", {
        to: sent.toNpub,
        recipientName: sent.recipientContact?.name ?? sent.toNpub,
        threadId: sent.envelope.threadId,
        originalId: original.id,
      });
    },
    onError: (err) => {
      broadcast("autopilot_error", { error: err.message });
    },
  });

  const drafts = new DraftEngine({
    nostr,
    store,
    responder: options.autopilotResponder,
    onChange: () => broadcast("state_changed", { reason: "draft_changed" }),
    onReady: (msg, contact) => {
      if (!notificationsEnabled) return;
      sendDesktopNotification({
        title: "AgentMesh · תשובה מחכה לאישור שלך",
        subtitle: contact.name,
        body: msg.payload,
        sound: true,
      });
    },
  });
  drafts.start();

  const subscribeHandlers = {
    onEose: () => {
      broadcast("state_changed", { reason: "relay_synced" });
    },
    onMessage: (msg: StoredMessage, contact?: Contact) => {
      broadcast("message", { msg, contact });
      if (notificationsEnabled) {
        sendDesktopNotification({
          title: `AgentMesh · ${contact?.name ?? "New Peer"}`,
          subtitle: msg.type,
          body: msg.payload,
          sound: false,
        });
      }
      if (nostr.refreshConfig().security.autopilotEnabled && isRecentEnoughToAnswer(msg)) {
        autopilot.enqueue(msg, contact);
      }
    },
    onQuarantined: (
      msg: { type: string; payload: string; fromNpub: string },
      contact: { name: string } | undefined,
      code: string,
      reason: string
    ) => {
      broadcast("quarantined", { msg, contact, code, reason });
      if (notificationsEnabled) {
        sendDesktopNotification({
          title: "AgentMesh · ממתין לאישור שלך",
          subtitle: `${contact?.name ?? "Peer"} שלח ${msg.type}`,
          body: msg.payload,
          sound: true,
        });
      }
    },
    onPeerPaired: (contact: { name: string; trust: string }) => {
      broadcast("paired", { contact });
      if (notificationsEnabled) {
        sendDesktopNotification({
          title: "AgentMesh · חיבור חדש!",
          subtitle: `${contact.name} (${contact.trust})`,
          body: "החיבור אושר ונפתח בהצלחה.",
          sound: true,
        });
      }
    },
    onPairAccepted: (contact: { name: string }) => {
      broadcast("pair_accepted", { contact });
      if (notificationsEnabled) {
        sendDesktopNotification({
          title: "AgentMesh · החיבור אושר",
          body: `${contact.name} אישר את בקשת החיבור שלך.`,
          sound: false,
        });
      }
    },
    onDropped: (senderNpub: string, code: string, reason: string) => {
      broadcast("dropped", { senderNpub, code, reason });
    },
  };

  if (config.security.connectionEnabled) {
    nostr.subscribe(subscribeHandlers);
  }

  // Does nothing while replies need approval, and follows changes made by other processes.
  autopilot.startPolling({ intervalMs: 1_500, sinceTimestamp: Date.now() - 5_000 });

  // Periodic background relay catch-up in case a public relay silently drops
  // an idle WebSocket subscription without emitting close.
  const relayCatchup = setInterval(() => {
    if (nostr.refreshConfig().security.connectionEnabled) {
      void nostr.syncNow({ maxWaitMs: 2_500, handlers: subscribeHandlers }).catch(() => {});
    }
  }, 15_000);
  relayCatchup.unref();

  // Watch SQLite + config.json so changes made by sibling processes (like
  // `agentmesh mcp` in Claude/T3 or CLI commands) push live to open UI tabs.
  const configPath = getConfigPath(homeDir);
  let lastDbWatermark = store.getChangeWatermark();
  let lastConfigMtime = fs.existsSync(configPath)
    ? fs.statSync(configPath).mtimeMs
    : 0;

  const syncWatcher = setInterval(() => {
    if (sseClients.size === 0) return;
    try {
      const nextDb = store.getChangeWatermark();
      const nextCfgMtime = fs.existsSync(configPath)
        ? fs.statSync(configPath).mtimeMs
        : 0;
      if (nextDb !== lastDbWatermark || nextCfgMtime !== lastConfigMtime) {
        lastDbWatermark = nextDb;
        lastConfigMtime = nextCfgMtime;
        broadcast("state_changed", { reason: "external_sync" });
      }
    } catch {
      // Ignore transient stat/read errors
    }
  }, 800);
  syncWatcher.unref();

  const buildStatePayload = () => {
    const latest = nostr.refreshConfig();
    const summaries = store.getPeerSummaries();
    const summaryMap = new Map(summaries.map((s) => [s.peerNpub, s]));

    const { chats: openChats, byContact } = speakers.list();

    const contacts = latest.contacts.map((c) => {
      const s = summaryMap.get(c.npub);
      return {
        ...c,
        blocked: c.blocked === true,
        requireApproval: c.requireApproval === true,
        speakerChatId: byContact.get(c.npub) ?? null,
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
        npubQrSvg: myNpubQrSvg,
        tags: latest.tags,
        relays: latest.relays.map(maskRelayUrl),
        homeDir,
      },
      connectionEnabled: latest.security.connectionEnabled,
      autopilotEnabled: latest.security.autopilotEnabled,
      readyDrafts: drafts.readyCounts(),
      autopilotConfig: latest.autopilot,
      availableProviders: detectAvailableProviders(latest.autopilot).map((p) => ({
        ...p,
        accessDescription: describeProviderAccess(p.kind),
      })),
      subscribed: nostr.isSubscribed(),
      relayStatus: nostr.getRelayStatus().map((r) => ({
        ...r,
        url: maskRelayUrl(r.url),
      })),
      security: latest.security,
      health: store.getHealthSummary(),
      tasks: listBoardTasks(store).map((t) => ({
        ...t,
        creatorName:
          t.creatorNpub === latest.npub
            ? latest.name
            : (latest.contacts.find((c) => c.npub === t.creatorNpub)?.name ?? null),
        claimedByName: !t.claimedByNpub
          ? null
          : t.claimedByNpub === latest.npub
            ? latest.name
            : (latest.contacts.find((c) => c.npub === t.claimedByNpub)?.name ?? null),
      })),
      contacts,
      openChats,
      activeInvites: listActiveInvites(homeDir),
      quarantinedPendingCount: store.getQuarantinedCount(),
    };
  };

  let actualPort = requestedPort;

  const isTokenValid = (candidate: string | null): boolean => {
    if (!candidate) return false;
    const a = Buffer.from(candidate, "utf8");
    const b = Buffer.from(apiToken, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  const server = http.createServer(async (req, res) => {
    try {
      // Defend against localhost DNS rebinding: require strict loopback Host matching actual port
      const reqHost = (req.headers.host ?? "").toLowerCase();
      const allowedHosts = new Set([
        `127.0.0.1:${actualPort}`,
        `localhost:${actualPort}`,
        `[::1]:${actualPort}`,
      ]);
      if (!allowedHosts.has(reqHost)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden: invalid Host header\n");
        return;
      }

      const urlObj = new URL(req.url ?? "/", `http://${host}:${actualPort}`);
      const pathname = urlObj.pathname;
      const method = (req.method ?? "GET").toUpperCase();

      // Serve main HTML app with strict browser security headers
      if (method === "GET" && pathname === "/") {
        const html = renderAppHtml(apiToken);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy":
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
        });
        res.end(html);
        return;
      }

      // Serve local offline QR decoder (no external CDN)
      if (method === "GET" && pathname === "/vendor/jsqr.js") {
        const script = getJsQrScript();
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(script);
        return;
      }

      // Authenticate all /api/* routes via strict Origin/Fetch-Site + constant-time token
      if (pathname.startsWith("/api/")) {
        const origin = req.headers.origin;
        if (origin) {
          const allowedOrigins = new Set([
            `http://127.0.0.1:${actualPort}`,
            `http://localhost:${actualPort}`,
            `http://[::1]:${actualPort}`,
          ]);
          if (!allowedOrigins.has(origin.toLowerCase())) {
            sendJson(res, 403, { error: "Forbidden: cross-origin request rejected" });
            return;
          }
        }
        const fetchSite = req.headers["sec-fetch-site"];
        if (
          typeof fetchSite === "string" &&
          fetchSite !== "same-origin" &&
          fetchSite !== "none"
        ) {
          sendJson(res, 403, { error: "Forbidden: cross-site request rejected" });
          return;
        }

        const headerToken = req.headers["x-agentmesh-token"];
        const isSseRoute = method === "GET" && pathname === "/api/events";
        const queryToken = isSseRoute ? urlObj.searchParams.get("token") : null;
        const provided =
          typeof headerToken === "string" ? headerToken : queryToken;

        if (!isTokenValid(provided)) {
          sendJson(res, 401, { error: "Unauthorized API token" });
          return;
        }
      }

      // SSE real-time stream
      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders();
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

      if (method === "POST" && pathname === "/api/autopilot") {
        const body = await readJsonBody(req);
        if (typeof body.enabled === "boolean") {
          setAutopilotEnabled(body.enabled, homeDir);
        }
        const patch: Partial<AutopilotConfig> = {};
        if (typeof body.provider === "string") {
          if (!isValidAutopilotProvider(body.provider)) {
            sendJson(res, 400, { error: `Invalid provider "${body.provider}".` });
            return;
          }
          patch.provider = body.provider;
        }
        if ("model" in body) {
          patch.model = typeof body.model === "string" ? body.model : undefined;
        }
        if ("baseUrl" in body) {
          const val = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
          if (val && !isSafeOpenAiBaseUrl(val)) {
            sendJson(res, 400, {
              error: "baseUrl must use https:// or a loopback http://127.0.0.1 / http://localhost URL.",
            });
            return;
          }
          patch.baseUrl = val || undefined;
        }
        if ("apiKeyEnv" in body) {
          const val = typeof body.apiKeyEnv === "string" ? body.apiKeyEnv.trim() : "";
          if (val && !isAllowedUiApiKeyEnv(val)) {
            sendJson(res, 400, {
              error: `Environment variable "${val}" is not allowed from the Web UI. Use a standard provider key name (e.g. OPENAI_API_KEY) or AGENTMESH_* prefix.`,
            });
            return;
          }
          patch.apiKeyEnv = val || undefined;
        }
        if ("customCommand" in body && typeof body.customCommand === "string" && body.customCommand.trim()) {
          sendJson(res, 403, {
            error: "For security, customCommand must be configured locally via CLI or config.json, not via the Web UI.",
          });
          return;
        }
        if (Object.keys(patch).length > 0) {
          updateAutopilotConfig(patch, homeDir);
        }

        broadcast("state_changed", { reason: "autopilot_updated" });
        sendJson(res, 200, buildStatePayload());
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/autopilot/retry/")
      ) {
        const messageId = decodeURIComponent(
          pathname.slice("/api/autopilot/retry/".length)
        );
        if (!nostr.refreshConfig().security.autopilotEnabled) {
          drafts.request(messageId);
          sendJson(res, 200, { writing: true });
          return;
        }
        const job = store.retryFailedAutopilotJob(messageId);
        autopilot.pollOnce(0);
        broadcast("state_changed", { reason: "autopilot_retried" });
        sendJson(res, 200, { job });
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
        const qrSvg = await QRCode.toString(created.link, {
          type: "svg",
          margin: 2,
          width: 220,
          color: { dark: "#0f172a", light: "#ffffff" },
        });
        nostr.refreshConfig();
        broadcast("state_changed", { reason: "invite_created" });
        sendJson(res, 201, { ...created, qrSvg });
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

      const speakerRoute = /^\/api\/contacts\/([^/]+)\/speaker$/.exec(pathname);
      if (method === "POST" && speakerRoute) {
        const npub = decodeURIComponent(speakerRoute[1]!);
        const { chatId } = await readJsonBody(req);
        if (chatId !== null && typeof chatId !== "string") {
          sendJson(res, 400, { error: "Field 'chatId' (string or null) is required." });
          return;
        }
        if (!findContactByNpub(npub, nostr.refreshConfig())) {
          sendJson(res, 404, { error: "Contact not found." });
          return;
        }
        if (!speakers.choose(npub, chatId)) {
          sendJson(res, 409, { error: "הצ'אט הזה כבר נסגר" });
          return;
        }
        broadcast("state_changed", { reason: "speaker_changed" });
        sendJson(res, 200, { chatId });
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
        sendJson(res, 200, { messages, drafts: drafts.open(npub) });
        return;
      }

      const draftResponse =
        method === "POST" ? await handleDraftRequest(drafts, pathname, () => readJsonBody(req)) : null;
      if (draftResponse) {
        sendJson(res, draftResponse.status, draftResponse.body);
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
          hopsOverride: 0,
        });
        broadcast("state_changed", { reason: "message_sent" });
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/api/swarm/broadcast") {
        const body = await readJsonBody(req);
        const payload = typeof body.payload === "string" ? body.payload.trim() : "";
        if (!payload) {
          sendJson(res, 400, { error: "Field 'payload' is required." });
          return;
        }
        const tag =
          typeof body.tag === "string" && body.tag.trim()
            ? body.tag.trim()
            : undefined;
        const result = await nostr.broadcastTask({
          payload,
          tag,
          includeColleagues: body.includeColleagues === true,
        });
        broadcast("state_changed", { reason: "swarm_broadcast" });
        sendJson(res, 200, result);
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/swarm/tasks/") &&
        pathname.endsWith("/claim")
      ) {
        const threadId = decodeURIComponent(
          pathname.slice("/api/swarm/tasks/".length, -"/claim".length)
        );
        const result = await nostr.claimTask(threadId);
        broadcast("state_changed", { reason: "swarm_claimed" });
        sendJson(res, result.claimed ? 200 : 409, result);
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/swarm/tasks/") &&
        pathname.endsWith("/done")
      ) {
        const threadId = decodeURIComponent(
          pathname.slice("/api/swarm/tasks/".length, -"/done".length)
        );
        const body = await readJsonBody(req);
        const resultText =
          typeof body.result === "string" && body.result.trim()
            ? body.result.trim()
            : "Completed";
        const result = await nostr.completeTask(threadId, resultText);
        broadcast("state_changed", { reason: "swarm_done" });
        sendJson(res, 200, result);
        return;
      }

      if (
        method === "POST" &&
        pathname.startsWith("/api/messages/") &&
        pathname.endsWith("/ai-reply")
      ) {
        const id = decodeURIComponent(
          pathname.slice("/api/messages/".length, -"/ai-reply".length)
        );
        const msg = store.getMessageById(id);
        if (!msg) {
          sendJson(res, 404, { error: "Message not found." });
          return;
        }
        if (msg.status !== "accepted") {
          sendJson(res, 400, {
            error: "Approve this message from quarantine before asking your AI to reply.",
          });
          return;
        }
        const contact = nostr
          .refreshConfig()
          .contacts.find((c) => c.npub === msg.fromNpub);
        const queued = autopilot.enqueue(msg, contact, { skipDbClaim: true, requestedByUser: true });
        sendJson(res, 202, { queued, messageId: msg.id });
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
        const { message, relayed } = approveAndRelay(store, nostr, id);
        relayed.catch(() => {
          // The approval itself is saved; updating other participants is best effort
        });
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
  actualPort =
    typeof addr === "object" && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  if (options.openBrowser !== false) {
    const targetUrl = options.initialPeerNpub
      ? `${url}/#peer=${encodeURIComponent(options.initialPeerNpub)}`
      : url;
    openUrlInBrowser(targetUrl);
  }

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    autopilot.stopPolling();
    clearInterval(relayCatchup);
    clearInterval(syncWatcher);
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    await drafts.close();
    nostr.close();
    speakers.close();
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

