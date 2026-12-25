import crypto from "node:crypto";
import { z } from "zod";
import {
  decodeNpub,
  getNodeHome,
  isValidTrustLevel,
  loadConfig,
  saveConfig,
  type PendingInvite,
  type TrustLevel,
} from "./identity.js";
import { maskRelayUrl, stripRelayCredentials } from "./relay-validate.js";

export const INVITE_PREFIX = "agentmesh://pair/";
export const DEFAULT_INVITE_TTL_MINUTES = 15;

export function isSafeInviteRelayUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "0.0.0.0" || host.startsWith("169.254.")) {
      return false;
    }
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
    if (parsed.protocol === "wss:") {
      return !isLoopback;
    }
    // Allow plain ws:// ONLY for loopback (local testing/dev)
    if (parsed.protocol === "ws:") {
      return isLoopback;
    }
    return false;
  } catch {
    return false;
  }
}

const MAX_INVITE_RELAYS = 10;

const SafeRelayUrlSchema = z
  .string()
  .min(5)
  .max(256)
  .refine(isSafeInviteRelayUrl, "Invalid or unsafe invite relay URL");

const SafePeerNameSchema = z
  .string()
  .min(1)
  .max(64)
  .transform((v) => v.replace(/[\r\n\t\u0000-\u001f\u007f]/g, " ").trim())
  .refine((v) => v.length > 0, "Peer name cannot be empty");

export const InviteTokenPayloadSchema = z.object({
  v: z.literal(1),
  npub: z.string().startsWith("npub1"),
  name: SafePeerNameSchema,
  tags: z.array(z.string().max(48)).max(20).default([]),
  relays: z.array(SafeRelayUrlSchema).min(1).max(MAX_INVITE_RELAYS),
  code: z.string().min(16).max(128),
  expiresAt: z.number().int().positive(),
});

export type InviteTokenPayload = z.infer<typeof InviteTokenPayloadSchema>;

export const PairHandshakeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("PAIR_REQUEST"),
    code: z.string().min(16).max(128),
    npub: z.string().startsWith("npub1"),
    name: SafePeerNameSchema,
    tags: z.array(z.string().max(48)).max(20).default([]),
    timestamp: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("PAIR_ACCEPTED"),
    code: z.string().min(16).max(128),
    npub: z.string().startsWith("npub1"),
    name: SafePeerNameSchema,
    tags: z.array(z.string().max(48)).max(20).default([]),
    timestamp: z.number().int().positive(),
  }),
]);

export type PairHandshakeMessage = z.infer<typeof PairHandshakeSchema>;

export interface CreateInviteOptions {
  label?: string;
  trust?: TrustLevel;
  requireApproval?: boolean;
  ttlMinutes?: number;
  homeDir?: string;
}

/** Splits relays by whether the receiving side accepts them, since one bad URL makes it reject the whole link. */
function selectInviteRelays(relays: string[]): { usable: string[]; skipped: string[] } {
  const usable: string[] = [];
  const skipped: string[] = [];
  for (const relay of relays) {
    const url = stripRelayCredentials(relay);
    if (usable.length < MAX_INVITE_RELAYS && SafeRelayUrlSchema.safeParse(url).success) {
      usable.push(url);
    } else {
      skipped.push(maskRelayUrl(relay));
    }
  }
  return { usable, skipped };
}

export interface CreatedInvite {
  invite: PendingInvite;
  link: string;
  /** Relays left out of the link. The new peer has to add them by hand. */
  skippedRelays: string[];
}

export function createInviteLink(options: CreateInviteOptions = {}): CreatedInvite {
  const homeDir = options.homeDir ?? getNodeHome();
  const config = loadConfig(homeDir);

  const trust: TrustLevel = options.trust ?? "COLLEAGUE";
  if (!isValidTrustLevel(trust)) {
    throw new Error(`Invalid trust level "${String(trust)}".`);
  }

  const relays = selectInviteRelays(config.relays);
  if (relays.usable.length === 0) {
    throw new Error(
      `No configured relay can be used in an invite link (${relays.skipped.join(", ") || "none configured"}). ` +
        'Invites need a public wss:// relay for pairing, for example: agentmesh relays add "wss://nos.lol"'
    );
  }

  const ttlMinutes = Math.max(1, Math.min(options.ttlMinutes ?? DEFAULT_INVITE_TTL_MINUTES, 1440));
  const now = Date.now();
  const code = crypto.randomBytes(16).toString("hex");

  const invite: PendingInvite = {
    code,
    label: options.label?.trim() || undefined,
    defaultTrust: trust,
    requireApproval: options.requireApproval === true,
    createdAt: now,
    expiresAt: now + ttlMinutes * 60_000,
    revoked: false,
  };

  // Prune very old expired invites (> 7 days) to keep config.json tidy
  const sevenDaysAgo = now - 7 * 24 * 60 * 60_000;
  config.invites = config.invites.filter(
    (i) => i.expiresAt > sevenDaysAgo || (!i.revoked && !i.usedAt && i.expiresAt > now)
  );
  config.invites.push(invite);
  saveConfig(config, homeDir);

  const payload: InviteTokenPayload = {
    v: 1,
    npub: config.npub,
    name: config.name,
    tags: config.tags,
    relays: relays.usable,
    code: invite.code,
    expiresAt: invite.expiresAt,
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  return {
    invite,
    link: `${INVITE_PREFIX}${encoded}`,
    skippedRelays: relays.skipped,
  };
}

export function parseInviteLink(rawInput: string): InviteTokenPayload {
  const trimmed = rawInput.trim();
  const token = trimmed.startsWith(INVITE_PREFIX)
    ? trimmed.slice(INVITE_PREFIX.length)
    : trimmed;

  let jsonStr: string;
  try {
    jsonStr = Buffer.from(token, "base64url").toString("utf-8");
  } catch {
    throw new Error("Invalid invite link encoding.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    throw new Error("Invalid invite link payload (not valid JSON).");
  }

  const result = InviteTokenPayloadSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `Invalid invite link fields: ${result.error.issues.map((i) => i.message).join("; ")}`
    );
  }

  // Validate npub cryptographically
  decodeNpub(result.data.npub);

  if (Date.now() > result.data.expiresAt) {
    throw new Error("This invite link has expired. Ask your peer to generate a fresh one.");
  }

  return result.data;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function listActiveInvites(homeDir: string = getNodeHome()): PendingInvite[] {
  const config = loadConfig(homeDir);
  const now = Date.now();
  return config.invites.filter(
    (i) => !i.revoked && !i.usedAt && i.expiresAt > now
  );
}

export function hasActiveInvites(homeDir: string = getNodeHome()): boolean {
  return listActiveInvites(homeDir).length > 0;
}

export function consumeValidInvite(
  code: string,
  senderNpub: string,
  homeDir: string = getNodeHome()
): PendingInvite | null {
  const config = loadConfig(homeDir);
  const now = Date.now();

  const match = config.invites.find(
    (i) =>
      !i.revoked &&
      !i.usedAt &&
      i.expiresAt > now &&
      timingSafeEqualStr(i.code, code)
  );

  if (!match) return null;

  match.usedByNpub = senderNpub;
  match.usedAt = now;
  saveConfig(config, homeDir);
  return match;
}

export function revokeInvite(
  codeOrPrefix: string,
  homeDir: string = getNodeHome()
): PendingInvite {
  const config = loadConfig(homeDir);
  const trimmed = codeOrPrefix.trim();
  const matches = config.invites.filter(
    (i) => i.code === trimmed || i.code.startsWith(trimmed)
  );
  if (matches.length === 0) {
    throw new Error(`No invite found matching "${trimmed}".`);
  }
  if (matches.length > 1) {
    throw new Error(`Prefix "${trimmed}" matched multiple invites. Provide more characters.`);
  }
  const target = matches[0]!;
  target.revoked = true;
  saveConfig(config, homeDir);
  return target;
}
