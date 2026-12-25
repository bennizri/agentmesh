import { icon } from "./icons.js";
import { MANAGER_PLAYBOOK } from "./manager-playbook.js";

/** Browser script, part 7: the three Swarm columns, task cards and their actions. */
export const BOARD_SCRIPT = String.raw`
const COLUMN_EMPTY = {
  OPEN: "אין משימות שמחכות. שדר משימה למעלה",
  CLAIMED: "אף סוכן לא עובד כרגע על משימה",
  DONE: "עוד לא הושלמו משימות",
};
const expandedTexts = new Set();
const doneDrafts = new Map(); // threadId -> text, for every open "mark as done" form

function machineName(npub, name) {
  if (npub === state.node.npub) return "המחשב הזה";
  return name || shortNpub(npub);
}

// Long text is folded to three lines. The button appears only when there is more to read.
function foldedTextHtml(text, cls, key) {
  const isLong = text.length > 180 || text.split("\n").length > 3;
  const isOpen = expandedTexts.has(key);
  const shown = isLong && !isOpen ? text.replace(/\n\s*\n/g, "\n") : text;
  const body = '<div class="user-text ' + cls + (isLong && !isOpen ? " clamp" : "") + '" dir="auto">' + escapeHtml(shown) + '</div>';
  if (!isLong) return body;
  return body + '<button type="button" class="btn-link" data-expand="' + escapeHtml(key) + '" data-focus="expand-' + escapeHtml(key) + '" aria-expanded="' + isOpen + '">' +
    (isOpen ? "הצג פחות" : "הצג הכול") + '</button>';
}

function taskOwnerHtml(task) {
  const name = machineName(task.claimedByNpub, task.claimedByName);
  return '<span class="task-owner">' + avatarHtml(task.claimedByNpub, name, "xs") + '<bdi>' + escapeHtml(name) + '</bdi></span>';
}

function taskActionHtml(task) {
  const id = escapeHtml(task.threadId);
  const off = state.connectionEnabled ? "" : " disabled";
  if (task.status === "OPEN") {
    return '<button type="button" class="btn-small" data-claim-task="' + id + '" data-focus="claim-' + id + '"' + off + '>קח למחשב הזה</button>';
  }
  if (task.status !== "CLAIMED" || doneDrafts.has(task.threadId)) return "";
  return '<button type="button" class="btn-small" data-done-task="' + id + '" data-focus="done-' + id + '"' + off + '>סמן שהושלמה</button>';
}

function doneFormHtml(task) {
  if (task.status !== "CLAIMED" || !doneDrafts.has(task.threadId)) return "";
  const id = escapeHtml(task.threadId);
  return '<form class="done-form field" data-done-form="' + id + '">' +
    '<span class="field-label">מה התוצאה</span>' +
    '<textarea class="user-text" dir="auto" rows="3" aria-label="תוצאת המשימה" data-done-text="' + id + '" data-focus="text-' + id + '" ' +
      'placeholder="קישור ל-PR, מה נבדק, מה נשאר"></textarea>' +
    '<div class="done-form-actions"><button type="submit" class="btn-primary btn-small" data-focus="submit-' + id + '">סיים משימה</button>' +
    '<button type="button" class="btn-small" data-done-cancel="' + id + '" data-focus="cancel-' + id + '">ביטול</button></div></form>';
}

// The worker reports a failure as DONE with a result that starts with "FAILED:".
function isFailedTask(task) {
  return task.status === "DONE" && (task.result || "").startsWith("FAILED:");
}

function taskCardHtml(task) {
  const failed = isFailedTask(task);
  const verb = failed ? "הסתיימה" : task.status === "DONE" ? "הושלמה" : "נלקחה";
  const failedPill = failed ? '<span class="pill pill-blocked">${icon("alert", 12)}נכשל</span>' : "";
  const result = task.result
    ? '<div class="task-text task-result">' + foldedTextHtml(task.result, "", task.threadId + ":result") + '</div>'
    : "";
  // Who holds the task is the first question in every column but OPEN, so it leads the card.
  const holder = task.claimedByNpub
    ? '<div class="task-meta">' + taskOwnerHtml(task) + failedPill + '<span class="task-time">' + verb + " " + fmtTime(task.updatedAt) + '</span></div>'
    : failedPill && '<div class="task-meta">' + failedPill + '</div>';
  const tag = task.targetTag ? tagPillsHtml([task.targetTag]) : "";
  return '<article class="task-card' + (task.status === "DONE" ? " is-done" : "") + (failed ? " is-failed" : "") + '">' + holder +
    '<div class="task-text">' + foldedTextHtml(task.title, "task-title", task.threadId + ":title") + '</div>' +
    result +
    doneFormHtml(task) +
    '<div class="task-foot"><span class="task-from">מאת <bdi>' + escapeHtml(machineName(task.creatorNpub, task.creatorName)) + '</bdi>, ' +
      fmtTime(task.createdAt) + '</span>' + tag + taskActionHtml(task) + '</div>' +
  '</article>';
}

function renderColumn(status) {
  const tasks = state.tasks.filter((t) => t.status === status);
  byId("columnCount" + status).textContent = String(tasks.length);
  const cards = byId("columnCards" + status);
  const html = tasks.length ? tasks.map(taskCardHtml).join("") : '<div class="column-empty">' + COLUMN_EMPTY[status] + '</div>';
  patchHtml(cards, html, () => {
    cards.querySelectorAll("[data-done-text]").forEach((field) => {
      field.value = doneDrafts.get(field.getAttribute("data-done-text")) || "";
    });
  });
}

// "Show all" stays only where three lines really hide something at this width.
function hideNeedlessFolds() {
  byId("swarmColumns").querySelectorAll(".clamp").forEach((text) => {
    if (text.clientHeight) text.nextElementSibling.hidden = text.scrollHeight <= text.clientHeight + 1;
  });
}

function dropClosedDrafts() {
  for (const [threadId, text] of doneDrafts) {
    if (state.tasks.some((t) => t.threadId === threadId && t.status === "CLAIMED")) continue;
    doneDrafts.delete(threadId);
    if (text.trim() && !inFlight.has("done:" + threadId)) showToast("המשימה נסגרה בינתיים, והתוצאה שכתבת לא נשלחה");
  }
}

function renderBoard() {
  dropClosedDrafts();
  renderMachines();
  renderTaskComposer();
  ["OPEN", "CLAIMED", "DONE"].forEach(renderColumn);
  hideNeedlessFolds();
}

function claimSwarmTask(threadId) {
  return run("claim:" + threadId, "המשימה לא נלקחה", async () => {
    try {
      await api("/api/swarm/tasks/" + encodeURIComponent(threadId) + "/claim", { method: "POST" });
      showToast("המשימה אצלך. שאר המחשבים עודכנו");
    } finally {
      await refreshState();
    }
  });
}

function submitDoneForm(threadId) {
  return run("done:" + threadId, "המשימה לא סומנה", async () => {
    await api("/api/swarm/tasks/" + encodeURIComponent(threadId) + "/done", {
      method: "POST",
      body: JSON.stringify({ result: doneDrafts.get(threadId).trim() || "הושלמה" }),
    });
    doneDrafts.delete(threadId);
    showToast("המשימה הושלמה. שאר המחשבים עודכנו");
    await refreshState();
  });
}

function focusInBoard(key) {
  byId("swarmColumns").querySelector('[data-focus="' + CSS.escape(key) + '"]')?.focus();
}

function openDoneForm(threadId) {
  doneDrafts.set(threadId, "");
  renderBoard();
  focusInBoard("text-" + threadId);
}

function cancelDoneForm(threadId) {
  doneDrafts.delete(threadId);
  renderBoard();
  focusInBoard("done-" + threadId);
}

function toggleFold(key) {
  if (!expandedTexts.delete(key)) expandedTexts.add(key);
  renderBoard();
}

byId("swarmColumns").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  if (btn.hasAttribute("data-claim-task")) void claimSwarmTask(btn.getAttribute("data-claim-task"));
  if (btn.hasAttribute("data-done-task")) openDoneForm(btn.getAttribute("data-done-task"));
  if (btn.hasAttribute("data-done-cancel")) cancelDoneForm(btn.getAttribute("data-done-cancel"));
  if (btn.hasAttribute("data-expand")) toggleFold(btn.getAttribute("data-expand"));
});
byId("swarmColumns").addEventListener("input", (e) => {
  const threadId = e.target.getAttribute("data-done-text");
  if (threadId) doneDrafts.set(threadId, e.target.value);
});
byId("swarmColumns").addEventListener("submit", (e) => {
  e.preventDefault();
  void submitDoneForm(e.target.getAttribute("data-done-form"));
});
window.addEventListener("resize", hideNeedlessFolds);

const MANAGER_PLAYBOOK_TEXT = ${JSON.stringify(MANAGER_PLAYBOOK)};
byId("btnCopyManagerPrompt").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(MANAGER_PLAYBOOK_TEXT);
    showToast("ההוראות הועתקו. הדבק אותן אצל הסוכן המנהל");
  } catch {
    showToast("ההעתקה נכשלה. אותו טקסט נמצא ב-MANAGER_PROMPT.md");
  }
});
`;
