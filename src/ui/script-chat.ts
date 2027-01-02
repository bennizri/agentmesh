import { icon } from "./icons.js";

/** Browser script, part 4: conversation header, its security switches and the composer. */
export const CHAT_SCRIPT = String.raw`
const chatDrafts = new Map(); // npub -> text not sent yet

function renderWelcome() {
  messagesShownFor = null;
  byId("chatHeader").style.display = "none";
  byId("composerOuter").style.display = "none";
  const rule = (text) => '<li>${icon("check")}<span>' + text + '</span></li>';
  patchHtml(byId("chatMessages"),
    '<div class="welcome">' +
      '<div><h2>הסוכנים שלך מדברים כאן בין מחשבים</h2>' +
      '<p>בחר שיחה מהרשימה, או חבר מחשב נוסף או עמית עם קישור חד-פעמי. כל חיבור נפתח ונסגר במתג אחד.</p></div>' +
      '<div class="welcome-actions">' +
        '<button type="button" class="btn-primary" data-welcome="invite">${icon("qr")}הזמנה חדשה</button>' +
        '<button type="button" data-welcome="join">${icon("link")}התחברות מקישור</button>' +
      '</div>' +
      '<ul class="welcome-rules">' +
        rule("רק מי שאישרת יכול לשלוח הודעות") +
        rule("משימה מעמית מחכה בהסגר עד שתאשר") +
        rule("הודעה עם סוד או מפתח נחסמת לפני השליחה") +
      '</ul>' +
    '</div>');
}

function patchContact(contact, changes, message) {
  return run("contact:" + contact.npub, "השינוי לא נשמר", async () => {
    await api("/api/contacts/" + encodeURIComponent(contact.npub), {
      method: "PATCH",
      body: JSON.stringify(changes),
    });
    showToast(message);
    await refreshState();
  });
}

async function toggleTrust(contact) {
  const upgrade = contact.trust !== "TRUSTED_SWARM";
  const yes = await askConfirm(upgrade
    ? {
        title: "לסמוך על " + contact.name + " כמחשב שלך?",
        body: "משימות ממנו יתקבלו בלי הסגר ובלי אישור שלך. מתאים רק למחשבים ולשרתים שלך.",
        action: "שדרג ל-SWARM",
      }
    : {
        title: "להחזיר את " + contact.name + " להיות עמית?",
        body: "מעכשיו משימות ממנו יחכו בהסגר עד שתאשר אותן.",
        action: "החזר לעמית",
      });
  if (!yes) return;
  const trust = upgrade ? "TRUSTED_SWARM" : "COLLEAGUE";
  await patchContact(contact, { trust }, "רמת האמון של " + contact.name + " היא עכשיו " + trust);
}

async function removePeer(contact) {
  const yes = await askConfirm({
    title: "להסיר את " + contact.name + "?",
    body: "כל הודעה חדשה ממנו תיזרק. כדי לדבר שוב תצטרכו הזמנה חדשה.",
    action: "הסר איש קשר",
    danger: true,
  });
  if (!yes) return;
  return run("contact:" + contact.npub, "איש הקשר לא הוסר", async () => {
    await api("/api/contacts/" + encodeURIComponent(contact.npub), { method: "DELETE" });
    chatDrafts.delete(contact.npub);
    if (selectedNpub === contact.npub) selectedNpub = null;
    updateUrl(false);
    showToast("איש הקשר הוסר");
    await refreshState();
  });
}

function speakerOptionsHtml(contact) {
  const chats = state.openChats || [];
  const option = (value, text) =>
    '<option value="' + escapeHtml(value) + '"' + (value === (contact.speakerChatId || "") ? " selected" : "") + '>' + escapeHtml(text) + '</option>';
  if (chats.length === 0) return option("", "אין צ'אט פתוח במחשב הזה");
  return option("", "אוטומטי: הצ'אט הראשון שיכתוב") + chats.map((chat) => option(
    chat.chatId,
    speakerName(chat) + " · " + (chat.folder ? chat.program + " · " : "") + "פעיל " + fmtTime(chat.lastActive)
  )).join("");
}

function renderSpeaker(contact) {
  const select = byId("chatSpeaker");
  select.disabled = !state.openChats?.length;
  select.onchange = () => {
    const chat = state.openChats.find((c) => c.chatId === select.value);
    select.blur();
    void chooseSpeaker(contact, chat);
  };
  // Replacing the options would close the list while the user is choosing.
  if (select === document.activeElement && select._npub === contact.npub) return;
  select._npub = contact.npub;
  patchHtml(select, speakerOptionsHtml(contact));
  select.value = contact.speakerChatId || "";
}

async function chooseSpeaker(contact, chat) {
  await run("speaker:" + contact.npub, "הסוכן לא הוחלף", async () => {
    await api("/api/contacts/" + encodeURIComponent(contact.npub) + "/speaker", {
      method: "POST",
      body: JSON.stringify({ chatId: chat ? chat.chatId : null }),
    });
    showToast(chat
      ? "הודעות חדשות מ-" + contact.name + " יגיעו אל " + speakerName(chat)
      : "הצ'אט הראשון שיכתוב אל " + contact.name + " ידבר איתו");
  });
  // Also after a failure, so the list shows the chat that really talks.
  await refreshState();
}

function renderChatHeader(contact) {
  renderSpeaker(contact);
  byId("chatHeader").style.display = "flex";
  const avatar = byId("chatAvatar");
  avatar.style.background = machineColor(contact.npub);
  avatar.textContent = initials(contact.name);
  byId("chatPeerName").textContent = contact.name;
  byId("chatPeerNpub").textContent = shortNpub(contact.npub);

  const trusted = contact.trust === "TRUSTED_SWARM";
  const trustEl = byId("chatPeerTrust");
  patchHtml(trustEl,
    '<button type="button" data-focus="trust" class="trust-toggle ' + (trusted ? "pill-swarm" : "pill-colleague") + '" title="' +
      (trusted ? "החלף ל-COLLEAGUE" : "שדרג ל-TRUSTED_SWARM") + '">' + contact.trust + '${icon("swap", 14)}</button>');
  trustEl.onclick = () => toggleTrust(contact);

  byId("knobPeerConn").className = "switch " + (contact.blocked ? "off-red" : "on");
  byId("labelPeerConn").textContent = contact.blocked ? "מנותק" : "מחובר";
  byId("pillPeerConn").setAttribute("aria-checked", String(!contact.blocked));
  byId("pillPeerConn").setAttribute("aria-label", "חיבור עם " + contact.name);
  byId("pillPeerConn").onclick = () => togglePeerBlocked(contact);

  byId("knobPeerApproval").className = "switch " + (contact.requireApproval ? "on" : "");
  byId("pillPeerApproval").setAttribute("aria-checked", String(contact.requireApproval));
  byId("pillPeerApproval").onclick = () => patchContact(
    contact,
    { requireApproval: !contact.requireApproval },
    contact.requireApproval ? "חזרה למדיניות הרגילה" : "כל הודעה ממנו תחכה לאישור שלך"
  );
  byId("btnRemovePeer").onclick = () => removePeer(contact);
}

function renderChatComposer(contact) {
  byId("composerOuter").style.display = "flex";
  const disabled = contact.blocked || !state.connectionEnabled;
  const input = byId("msgInput");
  const draft = chatDrafts.get(contact.npub) || "";
  if (input.value !== draft) input.value = draft;
  input.readOnly = disabled;
  byId("btnSend").disabled = disabled;
  if (contact.blocked) input.placeholder = "החיבור מנותק. הפעל את המתג למעלה כדי לשלוח";
  else input.placeholder = state.connectionEnabled ? "הודעה אל " + contact.name : "הצומת מנותק";
  byId("composerPeerStatus").textContent = contact.blocked
    ? "החיבור מנותק"
    : (contact.trust === "COLLEAGUE" ? "משימות ממנו מחכות לאישור שלך" : "משימות ממנו מתקבלות בלי אישור");
}

byId("chatMessages").addEventListener("click", (e) => {
  const action = e.target.closest("[data-welcome]")?.getAttribute("data-welcome");
  if (action === "invite") openInviteModal();
  if (action === "join") openJoinModal();
});

byId("msgInput").addEventListener("input", (e) => {
  if (selectedNpub) chatDrafts.set(selectedNpub, e.target.value);
});

// The peer and the text are fixed when Send is pressed. A slow send must not reach
// or erase what is being written to someone else in the meantime.
function sendChatMessage(npub, text) {
  return run("send:" + npub, "ההודעה לא נשלחה", async () => {
    await api("/api/send", {
      method: "POST",
      body: JSON.stringify({ to: npub, type: byId("msgType").value, payload: text.trim() }),
    });
    if (chatDrafts.get(npub) === text) {
      chatDrafts.delete(npub);
      if (selectedNpub === npub) byId("msgInput").value = "";
    }
    await refreshState();
  });
}

byId("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = chatDrafts.get(selectedNpub) || "";
  if (selectedNpub && text.trim()) void sendChatMessage(selectedNpub, text);
});
`;
