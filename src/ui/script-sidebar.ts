/** Browser script, part 3: contacts list. */
export const SIDEBAR_SCRIPT = String.raw`
function contactBadgeHtml(contact) {
  if (contact.quarantinedCount > 0) {
    return '<span class="pill pill-quarantine">' + contact.quarantinedCount + ' לאישור</span>';
  }
  const drafts = state.readyDrafts?.[contact.npub] || 0;
  if (drafts > 0) return '<span class="pill pill-quarantine">' + drafts + ' לשליחה</span>';
  return contact.unreadCount > 0 ? '<span class="pill pill-unread">' + contact.unreadCount + '</span>' : "";
}

// The open chat on this computer that talks with the contact, if there is one.
function speakerName(chat) {
  return chat.folder || chat.program;
}

function speakerLineHtml(contact) {
  const chat = state.openChats?.find((c) => c.chatId === contact.speakerChatId);
  if (!chat) return "";
  return '<span class="contact-speaker">מדבר: <bdi>' + escapeHtml(speakerName(chat)) + '</bdi></span>';
}

function contactCardHtml(contact) {
  const npub = escapeHtml(contact.npub);
  const blocked = contact.blocked === true;
  const trust = contact.trust === "TRUSTED_SWARM"
    ? '<span class="pill pill-swarm">SWARM</span>'
    : '<span class="pill pill-colleague">עמית</span>';
  const preview = blocked ? "החיבור מנותק" : (contact.lastPayload || shortNpub(contact.npub)).slice(0, 160);
  return '<div class="contact-card' + (contact.npub === selectedNpub ? " active" : "") + (blocked ? " is-blocked" : "") + '">' +
    '<button type="button" class="contact-main" data-select="' + npub + '" data-focus="select-' + npub + '">' +
      avatarHtml(contact.npub, contact.name) +
      '<span class="contact-info">' +
        '<span class="contact-row"><bdi class="contact-name">' + escapeHtml(contact.name) + '</bdi>' + trust +
          '<span class="contact-time" style="margin-inline-start:auto;">' + fmtDay(contact.lastMessageAt) + '</span></span>' +
        '<span class="contact-row"><span class="contact-preview" dir="auto">' + escapeHtml(preview) + '</span>' + contactBadgeHtml(contact) + '</span>' +
        speakerLineHtml(contact) +
      '</span>' +
    '</button>' +
    '<button type="button" class="contact-switch" role="switch" aria-label="חיבור עם ' + escapeHtml(contact.name) + '" aria-checked="' + !blocked + '" data-toggle="' + npub + '" data-focus="toggle-' + npub + '" ' +
      'title="' + (blocked ? "פתח חיבור" : "נתק חיבור") + '"><span class="switch ' + (blocked ? "off-red" : "on") + '"></span></button>' +
  '</div>';
}

function renderSidebar() {
  const list = byId("contactList");
  const q = searchQuery.trim().toLowerCase();
  const filtered = state.contacts.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.npub.toLowerCase().includes(q)
  );
  const empty = state.contacts.length ? "אין איש קשר בשם הזה" : "אין עדיין חיבורים. שלח הזמנה כדי לחבר מחשב או עמית";
  const html = filtered.length
    ? filtered.map(contactCardHtml).join("")
    : '<div class="contact-empty">' + empty + '</div>';
  patchHtml(list, html);
}

byId("contactList").addEventListener("click", (e) => {
  const toggle = e.target.closest("[data-toggle]");
  if (toggle) {
    const contact = state.contacts.find((c) => c.npub === toggle.getAttribute("data-toggle"));
    if (contact) void togglePeerBlocked(contact);
    return;
  }
  const card = e.target.closest("[data-select]");
  if (card) openPeer(card.getAttribute("data-select"));
});

function togglePeerBlocked(contact) {
  return patchContact(
    contact,
    { blocked: !contact.blocked },
    contact.blocked ? "החיבור עם " + contact.name + " נפתח מחדש" : "החיבור עם " + contact.name + " נותק"
  );
}

byId("searchInput").addEventListener("input", (e) => {
  searchQuery = e.target.value;
  renderSidebar();
});
`;
