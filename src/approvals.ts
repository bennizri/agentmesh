import type { NostrClient, TaskRelayResult } from "./nostr.js";
import type { MessageStore, StoredMessage } from "./storage.js";

export interface ApprovalResult {
  message: StoredMessage;
  /** Settles when the other participants of the Swarm task were updated. */
  relayed: Promise<TaskRelayResult>;
}

/** Approves a quarantined message and passes a CLAIMED or DONE on to the task's other participants. */
export function approveAndRelay(
  store: MessageStore,
  nostr: NostrClient,
  idOrPrefix: string
): ApprovalResult {
  const pending = store.getQuarantinedMessage(idOrPrefix);
  // Approving changes the task, so read its state first to know if this is a real change.
  const previousTask = store.getTask(pending.threadId);
  const message = store.approveQuarantinedMessage(pending.id);
  return { message, relayed: nostr.relayApprovedSwarmMessage(message, previousTask) };
}
