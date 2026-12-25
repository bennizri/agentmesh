import { decodeNpub } from "./identity.js";

export interface RelayFilter {
  ids?: string[];
  authors?: string[];
  kinds?: number[];
  "#p"?: string[];
  since?: number;
  until?: number;
  limit?: number;
}

export const MAX_FUTURE_SKEW_SEC = 15 * 60;
const MAX_FILTER_ARRAY_ITEMS = 256;
const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "auth",
  "key",
  "secret",
  "password",
]);

export function normalizePubkey(input: string): string {
  const trimmed = input.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return decodeNpub(trimmed);
}

/**
 * Parses an incoming HTTP request path/query without trusting the Host header.
 * Returns null on malformed URLs (e.g. "GET //") instead of throwing.
 */
export function safeParseRequestUrl(rawUrl: string | undefined): URL | null {
  const pathStr = rawUrl ?? "/";
  if (!pathStr.startsWith("/") || pathStr.startsWith("//")) {
    return null;
  }
  try {
    return new URL(pathStr, "http://relay.local");
  } catch {
    return null;
  }
}

export function isFutureTimestamp(
  createdAtSec: number,
  nowMs: number = Date.now()
): boolean {
  if (!Number.isSafeInteger(createdAtSec) || createdAtSec < 0) return true;
  return createdAtSec > Math.floor(nowMs / 1000) + MAX_FUTURE_SKEW_SEC;
}

function parseStringArray(
  value: unknown,
  field: string
): { ok: true; items: string[] } | { ok: false; error: string } {
  if (!Array.isArray(value) || value.length > MAX_FILTER_ARRAY_ITEMS) {
    return { ok: false, error: `invalid filter.${field}: expected string array` };
  }
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length === 0 || item.length > 128) {
      return { ok: false, error: `invalid filter.${field}: non-string entry` };
    }
    items.push(item.toLowerCase());
  }
  return { ok: true, items };
}

function parseIntArray(
  value: unknown,
  field: string
): { ok: true; items: number[] } | { ok: false; error: string } {
  if (!Array.isArray(value) || value.length > MAX_FILTER_ARRAY_ITEMS) {
    return { ok: false, error: `invalid filter.${field}: expected integer array` };
  }
  const items: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0) {
      return { ok: false, error: `invalid filter.${field}: non-integer entry` };
    }
    items.push(item);
  }
  return { ok: true, items };
}

function parseNonNegInt(
  value: unknown,
  field: string
): { ok: true; num: number } | { ok: false; error: string } {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return { ok: false, error: `invalid filter.${field}: expected non-negative integer` };
  }
  return { ok: true, num: value };
}

export function parseRelayFilter(
  raw: unknown
): { ok: true; filter: RelayFilter } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "invalid filter: expected object" };
  }
  const obj = raw as Record<string, unknown>;
  const filter: RelayFilter = {};

  for (const field of ["ids", "authors", "#p"] as const) {
    if (obj[field] !== undefined) {
      const parsed = parseStringArray(obj[field], field);
      if (!parsed.ok) return parsed;
      filter[field] = parsed.items;
    }
  }
  if (obj.kinds !== undefined) {
    const parsed = parseIntArray(obj.kinds, "kinds");
    if (!parsed.ok) return parsed;
    filter.kinds = parsed.items;
  }
  for (const field of ["since", "until", "limit"] as const) {
    if (obj[field] !== undefined) {
      const parsed = parseNonNegInt(obj[field], field);
      if (!parsed.ok) return parsed;
      filter[field] = parsed.num;
    }
  }
  return { ok: true, filter };
}

/** Masks sensitive query parameters (e.g. ?token=...) for safe logging and CLI display. */
export function maskRelayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) parsed.password = "***";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "***");
      }
    }
    return parsed.toString().replace(/\/$/, rawUrl.endsWith("/") ? "/" : "");
  } catch {
    return rawUrl;
  }
}

/** Removes sensitive query parameters (e.g. ?token=...) before embedding URLs in invite links. */
export function stripRelayCredentials(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString().replace(/\/$/, rawUrl.endsWith("/") ? "/" : "");
  } catch {
    return rawUrl;
  }
}
