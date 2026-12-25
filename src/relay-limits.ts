import { PeerRateLimiter } from "./security.js";

const WINDOW_MS = 60_000;
const DEFAULT_PER_MINUTE = 120;
/** Machines behind one proxy or office network share an IP, so the IP cap leaves room for about 10. */
const IP_CAP_MULTIPLIER = 10;

export interface RelayLimitOptions {
  /** Max new events per minute from one verified sender key. */
  maxEventsPerMinute?: number;
  /** Max REQ frames per minute on one connection. */
  maxReqsPerMinute?: number;
}

export interface RelayClient {
  ip: string;
  connectionId: string;
}

/**
 * Two levels of limits. The per-IP cap is checked first, before costly work. The fair
 * limit is per sender key (EVENT) or per connection (REQ), so one busy machine
 * behind Caddy or Cloudflare Tunnel cannot use up the quota of the others.
 */
export class RelayRateLimits {
  private readonly limiter = new PeerRateLimiter(WINDOW_MS);
  private readonly maxEvents: number;
  private readonly maxReqs: number;

  constructor(options: RelayLimitOptions = {}) {
    this.maxEvents = Math.max(1, options.maxEventsPerMinute ?? DEFAULT_PER_MINUTE);
    this.maxReqs = Math.max(1, options.maxReqsPerMinute ?? DEFAULT_PER_MINUTE);
  }

  checkEventIp(client: RelayClient): string | null {
    return this.check(`event-ip:${client.ip}`, this.maxEvents * IP_CAP_MULTIPLIER, "events/min per IP");
  }

  /** Call only after the signature was verified, so nobody can use up another sender's quota. */
  checkEventSender(pubkey: string): string | null {
    return this.check(`event-key:${pubkey.toLowerCase()}`, this.maxEvents, "events/min");
  }

  checkReq(client: RelayClient): string | null {
    return (
      this.check(`req-ip:${client.ip}`, this.maxReqs * IP_CAP_MULTIPLIER, "REQ/min per IP") ??
      this.check(`req-conn:${client.connectionId}`, this.maxReqs, "REQ/min")
    );
  }

  private check(key: string, max: number, unit: string): string | null {
    const rate = this.limiter.checkAndRecord(key, max);
    return rate.allowed ? null : `rate-limited: exceeded ${rate.limit} ${unit}`;
  }
}
