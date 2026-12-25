import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

/** One file per task this worker took, kept until its result was delivered. */
export interface JournalEntry {
  threadId: string;
  worktree?: string;
  /** Set when the work ended. Missing after a crash or a restart. */
  result?: string;
}

/** Peers choose the thread id, so it is never used as a file or branch name. */
export function taskKey(threadId: string): string {
  return createHash("sha256").update(threadId).digest("hex").slice(0, 12);
}

export class Journal {
  private readonly dir: string;

  constructor(homeDir: string) {
    this.dir = path.join(homeDir, "worker");
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  save(entry: JournalEntry): void {
    const file = this.file(entry.threadId);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(entry), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  remove(threadId: string): void {
    fs.rmSync(this.file(threadId), { force: true });
  }

  list(): JournalEntry[] {
    return fs
      .readdirSync(this.dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(fs.readFileSync(path.join(this.dir, name), "utf8")) as JournalEntry);
  }

  private file(threadId: string): string {
    return path.join(this.dir, `${taskKey(threadId)}.json`);
  }
}
