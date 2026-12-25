import { icon } from "./icons.js";

const COLUMNS = [
  { status: "OPEN", ring: "", title: "פתוחות" },
  { status: "CLAIMED", ring: "claimed", title: "בעבודה" },
  { status: "DONE", ring: "done", title: "הושלמו" },
] as const;

function renderTaskComposerMarkup(): string {
  return `
      <form class="task-composer" id="swarmComposer">
        <div class="task-composer-line">
          <textarea id="swarmTaskInput" class="user-text" dir="auto" rows="1" placeholder="משימה חדשה" aria-label="משימה חדשה"></textarea>
          <button type="submit" class="btn-primary" id="btnBroadcastTask">שדר משימה</button>
        </div>
        <div class="task-composer-bar">
          <span class="task-recipients" id="swarmRecipients" aria-live="polite"></span>
          <label>רק למחשבים עם התג
            <input id="swarmTagInput" class="user-text" type="text" dir="auto" list="swarmTagOptions" placeholder="הכול" />
            <datalist id="swarmTagOptions"></datalist>
          </label>
          <label><input id="swarmIncludeColleagues" type="checkbox" />לשלוח גם לעמיתים</label>
        </div>
      </form>`;
}

function renderMachineRailMarkup(): string {
  return `
    <aside class="machine-rail" aria-labelledby="machineRailTitle">
      <h2 class="rail-title" id="machineRailTitle">מחשבים</h2>
      <div class="machines" id="swarmMachines"></div>
      <div class="rail-actions">
        <button type="button" id="btnAddMachine">${icon("qr")}חבר מחשב</button>
        <button type="button" class="btn-ghost" id="btnCopyManagerPrompt" title="טקסט מוכן להדבקה אצל הסוכן שמנהל את האחרים">${icon("copy")}הוראות לסוכן מנהל</button>
      </div>
    </aside>`;
}

function renderColumnMarkup(column: (typeof COLUMNS)[number]): string {
  return `
        <section class="column" aria-labelledby="columnTitle${column.status}">
          <header class="column-head">
            <span class="ring ${column.ring}"></span>
            <h2 id="columnTitle${column.status}">${column.title}</h2>
            <span class="column-code">${column.status}</span>
            <span class="column-count" id="columnCount${column.status}">0</span>
          </header>
          <div class="column-cards" id="columnCards${column.status}"></div>
        </section>`;
}

/** Swarm view: machines and what each one is doing, a composer, and the three columns. */
export function renderBoardViewMarkup(): string {
  return `
  <main class="board-view" id="boardView" hidden>${renderMachineRailMarkup()}
    <div class="board-inner">
      <div class="board-notice" id="swarmPendingNotice" hidden>
        ${icon("alert")}
        <span id="swarmPendingText"></span>
        <button type="button" class="btn-small" id="btnOpenPending">עבור לאישור</button>
      </div>${renderTaskComposerMarkup()}
      <div class="columns" id="swarmColumns">${COLUMNS.map(renderColumnMarkup).join("")}
      </div>
    </div>
  </main>`;
}
