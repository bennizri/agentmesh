import type { MessageStore, SwarmTask } from "../storage.js";

const MAX_ACTIVE_PER_COLUMN = 200;
const MAX_DONE = 50;

/**
 * Tasks for the Swarm board. Each status has its own limit, so a long history
 * of finished tasks never pushes an old task that is still open off the board.
 */
export function listBoardTasks(store: MessageStore): SwarmTask[] {
  return [
    ...store.listTasks({ status: "OPEN", limit: MAX_ACTIVE_PER_COLUMN }),
    ...store.listTasks({ status: "CLAIMED", limit: MAX_ACTIVE_PER_COLUMN }),
    ...store.listTasks({ status: "DONE", limit: MAX_DONE }),
  ];
}
