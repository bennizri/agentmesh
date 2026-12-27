import type { DraftEngine } from "./engine.js";

export interface DraftResponse {
  status: number;
  body: Record<string, unknown>;
}

const ROUTE = /^\/api\/drafts\/([^/]+)\/(write|send|discard)$/;

/** Handles `POST /api/drafts/<message id>/<action>`. Null when the path is something else. */
export async function handleDraftRequest(
  engine: DraftEngine,
  pathname: string,
  readBody: () => Promise<Record<string, unknown>>
): Promise<DraftResponse | null> {
  const match = ROUTE.exec(pathname);
  if (!match) return null;
  const messageId = decodeURIComponent(match[1] ?? "");
  if (match[2] === "discard") {
    return { status: 200, body: { discarded: engine.discard(messageId) } };
  }
  const body = await readBody();
  try {
    if (match[2] === "write") {
      engine.request(messageId);
      return { status: 202, body: { writing: true } };
    }
    await engine.send(messageId, typeof body.text === "string" ? body.text : "");
    return { status: 200, body: { sent: true } };
  } catch (err) {
    return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
  }
}
