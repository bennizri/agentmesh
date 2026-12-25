import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import * as nip19 from "nostr-tools/nip19";

export const TRUST_LEVELS = ["TRUSTED_SWARM", "COLLEAGUE"] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

export const DEFAULT_RELAYS: readonly string[] = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

export interface Contact {
  name: string;
  npub: string;
  trust: TrustLevel;
  tags: string[];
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
  const configPath = getConfigPath(homeDir);
  const tmpPath = `${configPath}.tmp`;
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
          addedAt: typeof c.addedAt === "number" ? c.addedAt : Date.now(),
        }))
      : [],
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
  homeDir?: string;
}

export function addContact(options: AddContactOptions): Contact {
  const homeDir = options.homeDir ?? getNodeHome();
  const config = loadConfig(homeDir);

  const name = options.name.trim();
  if (!name) {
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

  const contact: Contact = {
    name,
    npub: trimmedNpub,
    trust: options.trust,
    tags: options.tags ?? [],
    addedAt: Date.now(),
  };

  const existingIndex = config.contacts.findIndex(
    (c) =>
      c.npub === trimmedNpub ||
      c.name.toLowerCase() === name.toLowerCase()
  );

  if (existingIndex >= 0) {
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
