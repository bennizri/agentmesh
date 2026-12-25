import path from "node:path";
import Database from "better-sqlite3";

function lockPath(homeDir: string): string {
  return path.join(homeDir, "worker.lock.db");
}

/**
 * Allows one worker per node home. The lock is a SQLite transaction, so the OS releases it
 * even after a crash or a power loss, unlike a pid file. Returns null when it is taken.
 */
export function acquireWorkerLock(homeDir: string): (() => void) | null {
  const db = new Database(lockPath(homeDir), { timeout: 0 });
  try {
    db.exec("BEGIN EXCLUSIVE");
    return () => db.close();
  } catch (err) {
    db.close();
    if ((err as { code?: string }).code === "SQLITE_BUSY") return null;
    throw err;
  }
}

export function isWorkerRunning(homeDir: string): boolean {
  const release = acquireWorkerLock(homeDir);
  release?.();
  return release === null;
}
