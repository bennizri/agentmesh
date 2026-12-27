import { icon } from "./icons.js";

/** Browser script: suggested replies that wait for the user's approval. */
export const DRAFTS_SCRIPT = String.raw`
let openDrafts = {}; // message id -> draft, for the conversation on screen
const draftEdits = {}; // message id -> text the user is changing

function draftHtml(m) {
  const draft = openDrafts[m.id];
  if (!draft) return "";
  const id = escapeHtml(m.id);
  if (draft.state === "writing") {
    return '<div class="draft-card"><div class="draft-title">${icon("reply", 14)}ה-AI מכין הצעה לתשובה</div></div>';
  }
  if (draft.state === "failed") {
    return '<div class="draft-card"><div class="draft-title">ההצעה לא נכתבה</div>' +
      '<div class="error-text user-text" dir="auto">' + escapeHtml(draft.error || "") + '</div>' +
      '<div class="draft-actions"><button type="button" class="btn-small" data-draft-write="' + id + '" data-focus="draft-write-' + id + '">נסה שוב</button>' +
      '<button type="button" class="btn-ghost btn-small" data-draft-discard="' + id + '" data-focus="draft-drop-' + id + '">מחק</button></div></div>';
  }
  const text = draftEdits[m.id] ?? draft.text;
  const busy = draft.state === "sending" ? " disabled" : "";
  return '<div class="draft-card"><label class="draft-title" for="draft-' + id + '">הצעה לתשובה. לא נשלחה עדיין</label>' +
    (draft.error ? '<div class="error-text" dir="auto">' + escapeHtml(draft.error) + '</div>' : "") +
    '<textarea id="draft-' + id + '" rows="' + Math.min(10, 2 + Math.floor(draft.text.length / 60)) + '" dir="auto" data-draft-text="' + id + '" data-focus="draft-text-' + id + '"' + busy + '>' + escapeHtml(text) + '</textarea>' +
    '<div class="draft-actions">' +
      '<button type="button" class="btn-primary btn-small" data-draft-send="' + id + '" data-focus="draft-send-' + id + '"' + busy + '>${icon("check")}אשר ושלח</button>' +
      '<button type="button" class="btn-ghost btn-small" data-draft-discard="' + id + '" data-focus="draft-drop-' + id + '"' + busy + '>מחק</button>' +
    '</div></div>';
}

function setOpenDrafts(drafts) {
  openDrafts = Object.fromEntries(drafts.map((d) => [d.messageId, d]));
}

function draftAction(id, action, body) {
  return api("/api/drafts/" + encodeURIComponent(id) + "/" + action, { method: "POST", body: JSON.stringify(body || {}) });
}

function handleDraftClick(btn) {
  const id = btn.getAttribute("data-draft-send") || btn.getAttribute("data-draft-discard") || btn.getAttribute("data-draft-write");
  if (!id) return;
  void run("draft:" + id, "הפעולה לא הצליחה", async () => {
    if (btn.hasAttribute("data-draft-send")) {
      await draftAction(id, "send", { text: draftEdits[id] ?? openDrafts[id].text });
      delete draftEdits[id];
      showToast("התשובה נשלחה");
    } else if (btn.hasAttribute("data-draft-discard")) {
      await draftAction(id, "discard");
      delete draftEdits[id];
    } else {
      await draftAction(id, "write");
    }
    await refreshState();
  });
}

byId("chatMessages").addEventListener("input", (e) => {
  const id = e.target.getAttribute("data-draft-text");
  if (id) draftEdits[id] = e.target.value;
});
`;
