import path from "node:path";
import { isAlive } from "./processes.js";
import { WakeStore, type ProcessCheck, type WakeChat } from "./store.js";

export interface OpenChat {
  chatId: string;
  program: "Claude Code" | "Codex";
  /** Name of the folder the chat works in, or "" when it is not known. */
  folder: string;
  lastActive: number;
}

function describe(chat: WakeChat): OpenChat {
  return {
    chatId: chat.chatId,
    program: chat.chatId.startsWith("codex:") ? "Codex" : "Claude Code",
    folder: path.basename(chat.cwd ?? ""),
    lastActive: chat.lastActive,
  };
}

/** Lets the user see and choose, in `agentmesh ui`, which open chat talks with each contact. */
export class Speakers {
  private readonly store: WakeStore;

  /** The MessageStore must have created the database before. */
  constructor(dbPath: string, private readonly alive: ProcessCheck = isAlive) {
    this.store = new WakeStore(dbPath);
  }

  /** `byContact` maps a contact's npub to the id of its chat. */
  list(): { chats: OpenChat[]; byContact: Map<string, string> } {
    const open = this.store.openChats(this.alive);
    const owners = [...this.store.owners(open)];
    return { chats: open.map(describe), byContact: new Map(owners.map(([npub, chat]) => [npub, chat.chatId])) };
  }

  /** Null leaves the contact to the next chat that writes to them. False when the chat is not open anymore. */
  choose(contactNpub: string, chatId: string | null): boolean {
    if (chatId === null) {
      this.store.clearOwner(contactNpub);
      return true;
    }
    const chat = this.store.openChats(this.alive).find((c) => c.chatId === chatId);
    if (chat) this.store.setOwner(contactNpub, chat);
    return chat !== undefined;
  }

  close(): void {
    this.store.close();
  }
}
