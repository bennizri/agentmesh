import crypto from "node:crypto";
import { z } from "zod";

export const MESSAGE_TYPES = [
  "QUESTION",
  "ANSWER",
  "TASK",
  "CLAIMED",
  "DONE",
  "STATUS",
] as const;

export type MessageType = (typeof MESSAGE_TYPES)[number];

export const DEFAULT_MAX_HOPS = 6;
export const MAX_ALLOWED_MAX_HOPS = 32;

export const MessageEnvelopeSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().min(1).max(128),
  type: z.enum(MESSAGE_TYPES),
  from: z.string().startsWith("npub1"),
  hops: z.number().int().min(0),
  maxHops: z.number().int().min(1).max(MAX_ALLOWED_MAX_HOPS),
  payload: z.string(),
  timestamp: z.number().int().positive(),
});

export type MessageEnvelope = z.infer<typeof MessageEnvelopeSchema>;

export function isValidMessageType(value: string): value is MessageType {
  return (MESSAGE_TYPES as readonly string[]).includes(value);
}

export interface CreateEnvelopeParams {
  from: string;
  type: MessageType;
  payload: string;
  threadId?: string;
  hops?: number;
  maxHops?: number;
  timestamp?: number;
}

export function createEnvelope(params: CreateEnvelopeParams): MessageEnvelope {
  const maxHops = params.maxHops ?? DEFAULT_MAX_HOPS;
  const hops = params.hops ?? 0;

  if (hops > maxHops) {
    throw new Error(
      `Hop limit exceeded for thread ${params.threadId ?? "(new)"}: hops (${hops}) > maxHops (${maxHops}). Refusing to send to prevent an infinite agent loop.`
    );
  }

  const envelope: MessageEnvelope = {
    id: crypto.randomUUID(),
    threadId: params.threadId?.trim() || crypto.randomUUID(),
    type: params.type,
    from: params.from,
    hops,
    maxHops,
    payload: params.payload,
    timestamp: params.timestamp ?? Date.now(),
  };

  return MessageEnvelopeSchema.parse(envelope);
}

export type EnvelopeValidationResult =
  | {
      ok: true;
      envelope: MessageEnvelope;
    }
  | {
      ok: false;
      code:
        | "INVALID_JSON"
        | "SCHEMA_INVALID"
        | "SENDER_MISMATCH"
        | "MAX_HOPS_EXCEEDED";
      reason: string;
      envelope?: MessageEnvelope;
    };

export function parseAndValidateEnvelope(
  rawJson: string,
  expectedSenderNpub?: string
): EnvelopeValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      code: "INVALID_JSON",
      reason: `Decrypted payload is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const result = MessageEnvelopeSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      code: "SCHEMA_INVALID",
      reason: `Envelope schema validation failed: ${result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    };
  }

  const envelope = result.data;

  if (expectedSenderNpub && envelope.from !== expectedSenderNpub) {
    return {
      ok: false,
      code: "SENDER_MISMATCH",
      reason: `Envelope 'from' (${envelope.from}) does not match signed Nostr pubkey (${expectedSenderNpub})`,
      envelope,
    };
  }

  if (envelope.hops > envelope.maxHops) {
    return {
      ok: false,
      code: "MAX_HOPS_EXCEEDED",
      reason: `Envelope hops (${envelope.hops}) exceeds maxHops (${envelope.maxHops}) on thread ${envelope.threadId}`,
      envelope,
    };
  }

  return { ok: true, envelope };
}
