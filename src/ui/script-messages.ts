import { icon } from "./icons.js";

/** Browser script, part 5: message stream, quarantine approval and AI replies. */
export const MESSAGES_SCRIPT = String.raw`
function quarantineCardHtml(m) {
  const id = escapeHtml(m.id);
  return '<div class="msg-row quarantined"><div class="quarantine-card">' +
    '<div class="quarantine-head">' +
      '<div class="quarantine-title">${icon("alert", 18)}<span>ממתינה לאישור שלך <bdi>' + escapeHtml(m.type) + '</bdi></span></div>' +
      '<span class="quarantine-time">' + fmtTime(m.timestamp) + '</span>' +
    '</div>' +
    '<div class="quarantine-note">ה-AI שלך לא רואה את ההודעה הזו עד שתאשר אותה</div>' +
    '<div class="quarantine-payload user-text" dir="auto">' + escapeHtml(m.payload) + '</div>' +
    '<div class="quarantine-actions">' +
      '<button type="button" class="btn-primary" data-approve="' + id + '" data-focus="approve-' + id + '">${icon("check")}אשר ושחרר ל-AI</button>' +
      '<button type="button" class="btn-danger-soft" data-reject="' + id + '" data-focus="reject-' + id + '">${icon("close")}דחה לצמיתות</button>' +
    '</div>' +
  '</div></div>';
}

function bubbleHtml(m) {
  const canAiReply = m.direction === "inbound" && (m.type === "QUESTION" || m.type === "TASK") &&
    (!state.autopilotEnabled || m.hops < m.maxHops);
  return '<div class="msg-row ' + m.direction + '"><div class="bubble">' +
    '<div class="bubble-header"><bdi>' + escapeHtml(m.type) + '</bdi>' +
      '<span title="מספר הקפיצות בשרשור"><bdi dir="ltr">' + m.hops + '/' + m.maxHops + '</bdi> · ' + fmtTime(m.timestamp) + '</span></div>' +
    '<div class="bubble-body user-text" dir="auto">' + escapeHtml(m.payload) + '</div>' +
    (canAiReply && !openDrafts[m.id]
      ? '<div class="bubble-actions"><button type="button" class="btn-ghost btn-small" data-ai-reply="' + escapeHtml(m.id) + '" data-focus="ai-' + escapeHtml(m.id) + '">${icon("reply", 14)}' + (state.autopilotEnabled ? "תן ל-AI לענות" : "הכן הצעה לתשובה") + '</button></div>'
      : "") +
    draftHtml(m) +
  '</div></div>';
}

function emptyConversationHtml(contact) {
  return '<div class="welcome"><div><h2>אין עדיין הודעות עם <bdi>' + escapeHtml(contact.name) + '</bdi></h2>' +
    '<p>כתוב הודעה ראשונה למטה, או תן לסוכן שלך לכתוב דרך MCP.</p></div></div>';
}

let messagesShownFor = null; // whose messages are on screen
let chatPinned = true; // the reader is at the newest message

function scrollChatIfPinned() {
  const pane = byId("chatMessages");
  if (chatPinned) pane.scrollTop = pane.scrollHeight;
}

function chatNoteHtml(text) {
  return '<div class="welcome"><p>' + text + '</p></div>';
}

async function loadMessages(npub) {
  const contact = state.contacts.find((c) => c.npub === npub);
  if (!contact) return;
  const pane = byId("chatMessages");
  renderChatHeader(contact);
  renderChatComposer(contact);
  if (messagesShownFor !== npub) {
    // Never leave one peer's messages and approve buttons under another peer's name.
    messagesShownFor = null;
    chatPinned = true;
    patchHtml(pane, chatNoteHtml("טוען הודעות"));
  }

  const data = await api("/api/messages/" + encodeURIComponent(npub)).catch(() => null);
  if (npub !== selectedNpub) return;
  if (!data) {
    if (messagesShownFor !== npub) patchHtml(pane, chatNoteHtml("ההודעות לא נטענו. מנסים שוב"));
    return;
  }
  messagesShownFor = npub;
  setOpenDrafts(data.drafts);
  patchHtml(pane, data.messages.length
    ? data.messages.map((m) => (m.status === "quarantined" ? quarantineCardHtml(m) : bubbleHtml(m))).join("")
    : emptyConversationHtml(contact));
  scrollChatIfPinned();
}

function requestAiReply(btn) {
  return run("ai:" + btn.getAttribute("data-ai-reply"), "ה-AI לא התחיל לענות", async () => {
    const id = btn.getAttribute("data-ai-reply");
    if (!state.autopilotEnabled) {
      await draftAction(id, "write");
      return refreshState();
    }
    await api("/api/messages/" + encodeURIComponent(id) + "/ai-reply", { method: "POST" });
    showToast("ה-AI מכין תשובה וישלח אותה");
  });
}

function decideQuarantine(id, decision) {
  return run("quarantine:" + id, "ההחלטה לא נשמרה", async () => {
    await api("/api/quarantine/" + encodeURIComponent(id) + "/" + decision, { method: "POST" });
    showToast(decision === "approve" ? "ההודעה אושרה ושוחררה ל-AI שלך" : "ההודעה נדחתה לצמיתות");
    await refreshState();
  });
}

byId("chatMessages").addEventListener("scroll", (e) => {
  const pane = e.target;
  if (pane.clientHeight) chatPinned = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
});

byId("chatMessages").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  handleDraftClick(btn);
  if (btn.hasAttribute("data-ai-reply")) void requestAiReply(btn);
  if (btn.hasAttribute("data-approve")) void decideQuarantine(btn.getAttribute("data-approve"), "approve");
  if (btn.hasAttribute("data-reject")) void decideQuarantine(btn.getAttribute("data-reject"), "reject");
});
`;
