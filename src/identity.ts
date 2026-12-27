import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import * as nip19 from "nostr-tools/nip19";

export const TRUST_LEVELS = ["TRUSTED_SWARM", "COLLEAGUE"] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

export const AUTOPILOT_PROVIDERS = [
  "claude",
  "codex",
  "gemini",
  "openai",
  "custom",
] as const;
export type AutopilotProviderKind = (typeof AUTOPILOT_PROVIDERS)[number];

export interface AutopilotConfig {
  provider: AutopilotProviderKind;
  model?: string;
  /** Base URL for OpenAI-compatible APIs (OpenAI, OpenRouter, Groq, Ollama, etc.). */
  baseUrl?: string;
  /** Name of the environment variable holding the API key (never store raw keys here). */
  apiKeyEnv?: string;
  /** Executable path for provider === "custom". */
  customCommand?: string;
}

export const DEFAULT_AUTOPILOT_CONFIG: Readonly<AutopilotConfig> = {
  provider: "claude",
};

export function isValidAutopilotProvider(
  value: string
): value is AutopilotProviderKind {
  return (AUTOPILOT_PROVIDERS as readonly string[]).includes(value);
}

export const DEFAULT_RELAYS: readonly string[] = [
  "wss://nos.lol",
  "wss://relay.damus.io",
  "wss://relay.primal.net",
];

export interface SecurityConfig {
  /** Master online/offline toggle for the whole node (default: true). */
  connectionEnabled: boolean;
  /** Automatically invoke local Claude CLI (safe no-tools mode for COLLEAGUE) on incoming QUESTIONs (default: false). */
  autopilotEnabled: boolean;
  /** Set once the user chose who answers. Before that, a running autopilot service means "for me". */
  replyModeChosen?: boolean;
  /** Strict allowlist: drop messages from npubs not in contacts (default: false). */
  allowUnknownSenders: boolean;
  /** Scan outbound payloads for secrets/tokens before encrypting (default: true). */
  enableOutboundDlp: boolean;
  /** Sliding-window max messages per minute per peer (default: 20). */
  maxMessagesPerMinutePerPeer: number;
  /** Max automatic AI replies per peer per 24h to cap API cost (default: 30). */
  maxAutopilotRepliesPerDayPerPeer: number;
  /** Quarantine TASK/CLAIMED/DONE messages from COLLEAGUE peers (default: true). */
  quarantineColleagueTasks: boolean;
}

export const DEFAULT_SECURITY_CONFIG: Readonly<SecurityConfig> = {
  connectionEnabled: true,
  autopilotEnabled: false,
  allowUnknownSenders: false,
  enableOutboundDlp: true,
  maxMessagesPerMinutePerPeer: 20,
  maxAutopilotRepliesPerDayPerPeer: 30,
  quarantineColleagueTasks: true,
};

export interface PendingInvite {
  code: string;
  label?: string;
  defaultTrust: TrustLevel;
  requireApproval: boolean;
  createdAt: number;
  expiresAt: number;
  usedByNpub?: string;
  usedAt?: number;
  revoked?: boolean;
}

export interface Contact {
  name: string;
  npub: string;
  trust: TrustLevel;
  tags: string[];
  blocked?: boolean;
  requireApproval?: boolean;
  /** Unix ms cutoff: ignore any messages sent before this timestamp (set on unblock). */
  acceptAfter?: number;
  addedAt: number;
}

export interface NodeConfig {
  version: 1;
  name: string;
  tags: string[];
  relays: string[];
  nsec: string;
  npub: string;
  contacts: Contact[];
  invites: PendingInvite[];
  security: SecurityConfig;
  autopilot: AutopilotConfig;
  createdAt: number;
}

export interface Keypair {
  secretKey: Uint8Array;
  pubkeyHex: string;
  nsec: string;
  npub: string;
}

export interface ResolvedRecipient {
  npub: string;
  pubkeyHex: string;
  contact?: Contact;
}

export function isValidTrustLevel(value: string): value is TrustLevel {
  return (TRUST_LEVELS as readonly string[]).includes(value);
}

export function getNodeHome(): string {
  const override =
    process.env.AGENTMESH_HOME?.trim() || process.env.AGENT_NODE_HOME?.trim();
  if (override && override.length > 0) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), ".agentmesh");
}

export function getConfigPath(homeDir: string = getNodeHome()): string {
  return path.join(homeDir, "config.json");
}

export function getDatabasePath(homeDir: string = getNodeHome()): string {
  return path.join(homeDir, "messages.db");
}

export function configExists(homeDir: string = getNodeHome()): boolean {
  return fs.existsSync(getConfigPath(homeDir));
}

export function decodeNpub(npub: string): string {
  const trimmed = npub.trim();
  let decoded: nip19.DecodedResult;
  try {
    decoded = nip19.decode(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid npub "${trimmed}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (decoded.type !== "npub") {
    throw new Error(`Expected an npub key, but received "${decoded.type}"`);
  }
  return decoded.data;
}

export function decodeNsec(nsec: string): Uint8Array {
  const trimmed = nsec.trim();
  let decoded: nip19.DecodedResult;
  try {
    decoded = nip19.decode(trimmed);
  } catch (err) {
    throw new Error(
      `Invalid nsec in config: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (decoded.type !== "nsec") {
    throw new Error(`Expected an nsec key, but received "${decoded.type}"`);
  }
  return decoded.data;
}

export function getKeypair(config: NodeConfig): Keypair {
  const secretKey = decodeNsec(config.nsec);
  const pubkeyHex = getPublicKey(secretKey);
  const derivedNpub = nip19.npubEncode(pubkeyHex);

  if (derivedNpub !== config.npub) {
    throw new Error(
      "Config integrity error: stored npub does not match nsec private key"
    );
  }

  return {
    secretKey,
    pubkeyHex,
    nsec: config.nsec,
    npub: derivedNpub,
  };
}

export function parseCommaSeparated(input?: string): string[] {
  if (!input) return [];
  return input
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function saveConfig(
  config: NodeConfig,
  homeDir: string = getNodeHome()
): void {
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(homeDir, 0o700);
  } catch {
    // ignore on platforms without POSIX chmod
  }
  const configPath = getConfigPath(homeDir);
  const suffix = `${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  const tmpPath = `${configPath}.${suffix}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2) + "\n", {
    encoding: "utf-8",
    mode: 0o600,
  });
  fs.renameSync(tmpPath, configPath);
}

export function loadConfig(homeDir: string = getNodeHome()): NodeConfig {
  const configPath = getConfigPath(homeDir);
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `AgentMesh node is not initialized at ${homeDir}. Run "agentmesh init --name <name>" first.`
    );
  }

  const raw = fs.readFileSync(configPath, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Failed to parse ${configPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const cfg = parsed as Partial<NodeConfig>;
  if (
    !cfg ||
    typeof cfg !== "object" ||
    typeof cfg.name !== "string" ||
    typeof cfg.nsec !== "string" ||
    typeof cfg.npub !== "string" ||
    !Array.isArray(cfg.relays)
  ) {
    throw new Error(`Invalid configuration format in ${configPath}`);
  }

  const rawSecurity = (cfg.security ?? {}) as Partial<SecurityConfig>;
  const security: SecurityConfig = {
    connectionEnabled:
      typeof rawSecurity.connectionEnabled === "boolean"
        ? rawSecurity.connectionEnabled
        : DEFAULT_SECURITY_CONFIG.connectionEnabled,
    autopilotEnabled:
      typeof rawSecurity.autopilotEnabled === "boolean"
        ? rawSecurity.autopilotEnabled
        : DEFAULT_SECURITY_CONFIG.autopilotEnabled,
    ...(rawSecurity.replyModeChosen === true ? { replyModeChosen: true } : {}),
    allowUnknownSenders:
      typeof rawSecurity.allowUnknownSenders === "boolean"
        ? rawSecurity.allowUnknownSenders
        : DEFAULT_SECURITY_CONFIG.allowUnknownSenders,
    enableOutboundDlp:
      typeof rawSecurity.enableOutboundDlp === "boolean"
        ? rawSecurity.enableOutboundDlp
        : DEFAULT_SECURITY_CONFIG.enableOutboundDlp,
    maxMessagesPerMinutePerPeer:
      typeof rawSecurity.maxMessagesPerMinutePerPeer === "number" &&
      rawSecurity.maxMessagesPerMinutePerPeer >= 0
        ? rawSecurity.maxMessagesPerMinutePerPeer
        : DEFAULT_SECURITY_CONFIG.maxMessagesPerMinutePerPeer,
    maxAutopilotRepliesPerDayPerPeer:
      typeof rawSecurity.maxAutopilotRepliesPerDayPerPeer === "number" &&
      rawSecurity.maxAutopilotRepliesPerDayPerPeer >= 0
        ? rawSecurity.maxAutopilotRepliesPerDayPerPeer
        : DEFAULT_SECURITY_CONFIG.maxAutopilotRepliesPerDayPerPeer,
    quarantineColleagueTasks:
      typeof rawSecurity.quarantineColleagueTasks === "boolean"
        ? rawSecurity.quarantineColleagueTasks
        : DEFAULT_SECURITY_CONFIG.quarantineColleagueTasks,
  };

  const rawAutopilot = (cfg.autopilot ?? {}) as Partial<AutopilotConfig>;
  const autopilot: AutopilotConfig = {
    provider:
      typeof rawAutopilot.provider === "string" &&
      isValidAutopilotProvider(rawAutopilot.provider)
        ? rawAutopilot.provider
        : DEFAULT_AUTOPILOT_CONFIG.provider,
    model:
      typeof rawAutopilot.model === "string" && rawAutopilot.model.trim()
        ? rawAutopilot.model.trim()
        : undefined,
    baseUrl:
      typeof rawAutopilot.baseUrl === "string" && rawAutopilot.baseUrl.trim()
        ? rawAutopilot.baseUrl.trim()
        : undefined,
    apiKeyEnv:
      typeof rawAutopilot.apiKeyEnv === "string" && rawAutopilot.apiKeyEnv.trim()
        ? rawAutopilot.apiKeyEnv.trim()
        : undefined,
    customCommand:
      typeof rawAutopilot.customCommand === "string" &&
      rawAutopilot.customCommand.trim()
        ? rawAutopilot.customCommand.trim()
        : undefined,
  };

  const normalized: NodeConfig = {
    version: 1,
    name: cfg.name,
    tags: Array.isArray(cfg.tags) ? cfg.tags.filter((t): t is string => typeof t === "string") : [],
    relays: cfg.relays.filter((r): r is string => typeof r === "string"),
    nsec: cfg.nsec,
    npub: cfg.npub,
    contacts: Array.isArray(cfg.contacts)
      ? cfg.contacts.map((c) => ({
          name: c.name,
          npub: c.npub,
          trust: isValidTrustLevel(c.trust) ? c.trust : "COLLEAGUE",
          tags: Array.isArray(c.tags) ? c.tags : [],
          blocked: c.blocked === true,
          requireApproval: c.requireApproval === true,
          acceptAfter: typeof c.acceptAfter === "number" ? c.acceptAfter : undefined,
          addedAt: typeof c.addedAt === "number" ? c.addedAt : Date.now(),
        }))
      : [],
    invites: Array.isArray(cfg.invites)
      ? cfg.invites
          .filter((i): i is PendingInvite => Boolean(i && typeof i.code === "string"))
          .map((i) => ({
            code: i.code,
            label: typeof i.label === "string" ? i.label : undefined,
            defaultTrust: isValidTrustLevel(i.defaultTrust) ? i.defaultTrust : "COLLEAGUE",
            requireApproval: i.requireApproval === true,
            createdAt: typeof i.createdAt === "number" ? i.createdAt : Date.now(),
            expiresAt: typeof i.expiresAt === "number" ? i.expiresAt : Date.now(),
            usedByNpub: typeof i.usedByNpub === "string" ? i.usedByNpub : undefined,
            usedAt: typeof i.usedAt === "number" ? i.usedAt : undefined,
            revoked: i.revoked === true,
          }))
      : [],
    security,
    autopilot,
    createdAt: typeof cfg.createdAt === "number" ? cfg.createdAt : Date.now(),
  };

  // Validate keypair consistency on load
  getKeypair(normalized);

  return normalized;
}

export interface InitIdentityOptions {
  name: string;
  tags?: string[];
  relays?: string[];
  force?: boolean;
  homeDir?: string;
}

export function initIdentity(options: InitIdentityOptions): NodeConfig {
  const homeDir = options.homeDir ?? getNodeHome();
  const configPath = getConfigPath(homeDir);

  if (fs.existsSync(configPath) && !options.force) {
    throw new Error(
      `Node already initialized at ${configPath}. Pass --force to overwrite (warning: generates a new identity).`
    );
  }

  const name = options.name.trim();
  if (!name) {
    throw new Error("Node name cannot be empty.");
  }

  const secretKey = generateSecretKey();
  const pubkeyHex = getPublicKey(secretKey);
  const nsec = nip19.nsecEncode(secretKey);
  const npub = nip19.npubEncode(pubkeyHex);

  const relays =
    options.relays && options.relays.length > 0
      ? options.relays
      : [...DEFAULT_RELAYS];

  const config: NodeConfig = {
    version: 1,
    name,
    tags: options.tags ?? [],
    relays,
    nsec,
    npub,
    contacts: [],
    invites: [],
    security: { ...DEFAULT_SECURITY_CONFIG },
    autopilot: { ...DEFAULT_AUTOPILOT_CONFIG },
    createdAt: Date.now(),
  };

  saveConfig(config, homeDir);
  return config;
}

export interface AddContactOptions {
  name: string;
  npub: string;
  trust: TrustLevel;
  tags?: string[];
  requireApproval?: boolean;
  /** When false (used by remote pairing), never overwrite an unrelated contact on name collision. */
  matchByName?: boolean;
  homeDir?: string;
}

function sanitizeContactName(raw: string): string {
  return raw
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}

function makeUniqueContactName(
  desired: string,
  contacts: Contact[],
  excludeNpub: string
): string {
  const taken = new Set(
    contacts
      .filter((c) => c.npub !== excludeNpub)
      .map((c) => c.name.toLowerCase())
  );
  if (!taken.has(desired.toLowerCase())) return desired;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${desired} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${desired}-${excludeNpub.slice(5, 11)}`;
}

export function addContact(options: AddContactOptions): Contact {
  const homeDir = options.homeDir ?? getNodeHome();
  const config = loadConfig(homeDir);

  const baseName = sanitizeContactName(options.name);
  if (!baseName) {
    throw new Error("Contact name cannot be empty.");
  }

  if (!isValidTrustLevel(options.trust)) {
    throw new Error(
      `Invalid trust level "${String(options.trust)}". Expected one of: ${TRUST_LEVELS.join(", ")}`
    );
  }

  const trimmedNpub = options.npub.trim();
  // Validate bech32 npub
  decodeNpub(trimmedNpub);

  if (trimmedNpub === config.npub) {
    throw new Error("Cannot add your own node npub as a contact.");
  }

  const matchByName = options.matchByName !== false;
  const existingIndex = config.contacts.findIndex((c) =>
    matchByName
      ? c.npub === trimmedNpub || c.name.toLowerCase() === baseName.toLowerCase()
      : c.npub === trimmedNpub
  );

  const finalName = matchByName
    ? baseName
    : makeUniqueContactName(baseName, config.contacts, trimmedNpub);

  const contact: Contact = {
    name: finalName,
    npub: trimmedNpub,
    trust: options.trust,
    tags: options.tags ?? [],
    blocked: false,
    requireApproval: options.requireApproval === true,
    addedAt: Date.now(),
  };

  const existing = config.contacts[existingIndex];
  if (existing) {
    if (existing.npub === trimmedNpub) {
      // Adding or pairing a contact again must not release messages that were blocked.
      contact.acceptAfter = existing.blocked ? Date.now() : existing.acceptAfter;
    }
    config.contacts[existingIndex] = contact;
  } else {
    config.contacts.push(contact);
  }

  saveConfig(config, homeDir);
  return contact;
}

export function listContacts(homeDir: string = getNodeHome()): Contact[] {
  const config = loadConfig(homeDir);
  return config.contacts;
}

export function setContactBlocked(
  nameOrNpub: string,
  blocked: boolean,
  homeDir: string = getNodeHome()
): Contact {
  return updateContact(nameOrNpub, { blocked }, homeDir);
}

export function updateContact(
  nameOrNpub: string,
  patch: {
    blocked?: boolean;
    requireApproval?: boolean;
    trust?: TrustLevel;
    name?: string;
  },
  homeDir: string = getNodeHome()
): Contact {
  const config = loadConfig(homeDir);
  const target = nameOrNpub.trim();
  const contact = config.contacts.find(
    (c) => c.npub === target || c.name.toLowerCase() === target.toLowerCase()
  );
  if (!contact) {
    throw new Error(`Contact "${nameOrNpub}" not found.`);
  }
  if (typeof patch.blocked === "boolean") {
    const wasBlocked = contact.blocked === true;
    contact.blocked = patch.blocked;
    // When re-enabling a previously blocked contact, drop any messages that were
    // published on Nostr relays while the contact was disconnected.
    if (wasBlocked && patch.blocked === false) {
      contact.acceptAfter = Date.now();
    }
  }
  if (typeof patch.requireApproval === "boolean") {
    contact.requireApproval = patch.requireApproval;
  }
  if (patch.trust !== undefined) {
    if (!isValidTrustLevel(patch.trust)) {
      throw new Error(`Invalid trust level "${String(patch.trust)}".`);
    }
    contact.trust = patch.trust;
  }
  if (patch.name !== undefined && patch.name.trim().length > 0) {
    contact.name = patch.name.trim();
  }
  saveConfig(config, homeDir);
  return contact;
}

export function removeContact(
  nameOrNpub: string,
  homeDir: string = getNodeHome()
): Contact {
  const config = loadConfig(homeDir);
  const target = nameOrNpub.trim();
  const idx = config.contacts.findIndex(
    (c) => c.npub === target || c.name.toLowerCase() === target.toLowerCase()
  );
  if (idx < 0) {
    throw new Error(`Contact "${nameOrNpub}" not found.`);
  }
  const [removed] = config.contacts.splice(idx, 1);
  saveConfig(config, homeDir);
  return removed!;
}

export function setConnectionEnabled(
  enabled: boolean,
  homeDir: string = getNodeHome()
): NodeConfig {
  const config = loadConfig(homeDir);
  config.security.connectionEnabled = enabled;
  saveConfig(config, homeDir);
  return config;
}

export function setAutopilotEnabled(
  enabled: boolean,
  homeDir: string = getNodeHome()
): NodeConfig {
  const config = loadConfig(homeDir);
  config.security.autopilotEnabled = enabled;
  config.security.replyModeChosen = true;
  saveConfig(config, homeDir);
  return config;
}

export function updateAutopilotConfig(
  patch: Partial<AutopilotConfig>,
  homeDir: string = getNodeHome()
): NodeConfig {
  const config = loadConfig(homeDir);
  if (patch.provider !== undefined) {
    if (!isValidAutopilotProvider(patch.provider)) {
      throw new Error(
        `Invalid autopilot provider "${String(patch.provider)}". Expected one of: ${AUTOPILOT_PROVIDERS.join(", ")}`
      );
    }
    config.autopilot.provider = patch.provider;
  }
  if ("model" in patch) {
    config.autopilot.model = patch.model?.trim() || undefined;
  }
  if ("baseUrl" in patch) {
    config.autopilot.baseUrl = patch.baseUrl?.trim() || undefined;
  }
  if ("apiKeyEnv" in patch) {
    const envName = patch.apiKeyEnv?.trim() || undefined;
    if (envName && !/^[A-Z_][A-Z0-9_]*$/i.test(envName)) {
      throw new Error(
        `apiKeyEnv must be an environment variable name (e.g. OPENAI_API_KEY), never a raw secret key.`
      );
    }
    config.autopilot.apiKeyEnv = envName;
  }
  if ("customCommand" in patch) {
    config.autopilot.customCommand = patch.customCommand?.trim() || undefined;
  }
  saveConfig(config, homeDir);
  return config;
}

export function findContactByNpub(
  npub: string,
  config: NodeConfig
): Contact | undefined {
  return config.contacts.find((c) => c.npub === npub);
}

export function resolveRecipient(
  nameOrNpub: string,
  config: NodeConfig
): ResolvedRecipient {
  const target = nameOrNpub.trim();
  if (!target) {
    throw new Error("Recipient cannot be empty.");
  }

  // Try matching by contact name first (case-insensitive)
  const byName = config.contacts.find(
    (c) => c.name.toLowerCase() === target.toLowerCase()
  );
  if (byName) {
    return {
      npub: byName.npub,
      pubkeyHex: decodeNpub(byName.npub),
      contact: byName,
    };
  }

  // Otherwise treat as npub
  if (target.startsWith("npub1")) {
    const pubkeyHex = decodeNpub(target);
    const byNpub = findContactByNpub(target, config);
    return {
      npub: target,
      pubkeyHex,
      contact: byNpub,
    };
  }

  throw new Error(
    `Unknown recipient "${target}". Provide a saved contact name or a valid npub1... key.`
  );
}
