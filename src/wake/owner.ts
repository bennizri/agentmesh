import { getDatabasePath } from "../identity.js";
import { MAX_ANCESTORS, isAlive, lookupWithPs, type ProcessLookup } from "./processes.js";
import { WakeStore, type ProcessCheck, type WakeChat } from "./store.js";

export type TakeResult = "taken" | "other_chat" | "unknown_chat";

export interface OwnerOptions {
  /** A process started by the chat: this one's parent, unless a test says otherwise. */
  startPid?: number;
  lookup?: ProcessLookup;
  alive?: ProcessCheck;
}

/**
 * Each contact is talked with by one open chat: the one that connected to them or wrote to them
 * first. Other chats on this computer are not woken by, or shown, that contact's messages.
 */
export class ConversationOwner {
  private readonly store: WakeStore;
  private readonly options: Required<OwnerOptions>;

  /** The MessageStore must have created the database before. */
  constructor(dbPath: string, options: OwnerOptions = {}) {
    this.store = new WakeStore(dbPath);
    this.options = { startPid: process.ppid, lookup: lookupWithPs, alive: isAlive, ...options };
  }

  /** With `onlyIfFree`, a contact that another open chat talks with stays there. */
  take(contactNpub: string, { onlyIfFree = false } = {}): TakeResult {
    const open = this.store.openChats(this.options.alive);
    const me = this.currentChat(open);
    const owner = this.store.owners(open).get(contactNpub);
    if (onlyIfFree && owner && owner.chatId !== me?.chatId) return "other_chat";
    if (!me) return "unknown_chat";
    this.store.setOwner(contactNpub, me);
    return "taken";
  }

  /** Contacts that another open chat talks with. */
  ownedByOthers(): string[] {
    const open = this.store.openChats(this.options.alive);
    const owners = [...this.store.owners(open)];
    if (owners.length === 0) return [];
    const me = this.currentChat(open);
    return owners.filter(([, chat]) => chat.chatId !== me?.chatId).map(([npub]) => npub);
  }

  close(): void {
    this.store.close();
  }

  /** The chat whose program started this process. If one program runs several chats, the one used last. */
  private currentChat(open: WakeChat[]): WakeChat | undefined {
    let pid = this.options.startPid;
    for (let i = 0; i < MAX_ANCESTORS && pid > 0; i += 1) {
      const chat = open.find((c) => c.hostPid === pid);
      if (chat) return chat;
      const info = this.options.lookup(pid);
      if (!info) return undefined;
      pid = info.parentPid;
    }
    return undefined;
  }
}

/** For commands an agent runs in its chat. Never fails the command that calls it. */
export function takeConversationFromCli(homeDir: string, contactNpub: string, options?: { onlyIfFree?: boolean }): void {
  try {
    const conversations = new ConversationOwner(getDatabasePath(homeDir));
    try {
      conversations.take(contactNpub, options);
    } finally {
      conversations.close();
    }
  } catch (err) {
    console.error(`[WARN] Could not tie the contact to this chat: ${err instanceof Error ? err.message : String(err)}`);
  }
}
