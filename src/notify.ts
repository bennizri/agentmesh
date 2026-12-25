import { execFile } from "node:child_process";

function escapeAppleScriptString(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, " ")
    .slice(0, 180);
}

/**
 * Displays a native macOS desktop notification via osascript without invoking a shell.
 * No-ops gracefully on non-macOS platforms or if Notification Center is unavailable.
 */
export function sendDesktopNotification(params: {
  title: string;
  subtitle?: string;
  body: string;
  sound?: boolean;
}): void {
  if (process.platform !== "darwin") {
    return;
  }

  const title = escapeAppleScriptString(params.title);
  const body = escapeAppleScriptString(params.body);
  const subtitleClause = params.subtitle
    ? ` subtitle "${escapeAppleScriptString(params.subtitle)}"`
    : "";
  const soundClause = params.sound ? ' sound name "Glass"' : "";

  const script = `display notification "${body}" with title "${title}"${subtitleClause}${soundClause}`;

  try {
    execFile("osascript", ["-e", script], { timeout: 3_000 }, () => {
      // Ignore notification delivery errors (e.g. Do Not Disturb / headless)
    });
  } catch {
    // Non-fatal
  }
}
