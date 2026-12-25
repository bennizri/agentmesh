/** Browser script, part 6: machines column and the new-task composer of the Swarm board. */
export const MACHINES_SCRIPT = String.raw`
function machineWorkHtml(npub) {
  const held = state.tasks.filter((t) => t.status === "CLAIMED" && t.claimedByNpub === npub);
  if (!held.length) return '<span class="machine-work">לא מחזיק משימה</span>';
  const more = held.length > 1 ? " ועוד " + (held.length - 1) : "";
  const firstLine = held[0].title.trim().split("\n")[0].slice(0, 120);
  return '<span class="machine-work busy"><span>עובד על</span><bdi>' + escapeHtml(firstLine) + '</bdi><span>' + more + '</span></span>';
}

function tagPillsHtml(tags) {
  return tags.map((t) => '<bdi class="pill pill-tag">' + escapeHtml(t) + '</bdi>').join("");
}

function machineStateHtml(on, label) {
  return '<span class="machine-state' + (on ? "" : " off") + '"><span class="lamp"></span>' + label + '</span>';
}

function ownMachineHtml() {
  const online = state.connectionEnabled;
  return '<div class="machine">' + avatarHtml(state.node.npub, state.node.name) +
    '<span class="machine-body">' +
      '<span class="machine-head"><bdi class="machine-name">' + escapeHtml(state.node.name) + '</bdi>' +
        machineStateHtml(online, online ? "מחובר" : "מנותק") + '</span>' +
      machineWorkHtml(state.node.npub) +
      '<span class="machine-meta"><span class="machine-own">המחשב הזה</span>' + tagPillsHtml(state.node.tags) + '</span>' +
    '</span></div>';
}

// The mesh has no presence signal, so a peer shows whether its connection is open
// and when a message last passed, never a guessed "online".
function peerMachineHtml(contact) {
  const npub = escapeHtml(contact.npub);
  const open = !contact.blocked && state.connectionEnabled;
  const trust = contact.trust === "TRUSTED_SWARM"
    ? '<span class="pill pill-swarm">SWARM</span>'
    : '<span class="pill pill-colleague">עמית</span>';
  const pending = contact.quarantinedCount > 0
    ? '<span class="pill pill-quarantine">' + contact.quarantinedCount + ' לאישור</span>'
    : "";
  const last = contact.lastMessageAt ? "הודעה אחרונה " + fmtTime(contact.lastMessageAt) : "אין עדיין הודעות";
  return '<button type="button" class="machine" data-open-peer="' + npub + '" data-focus="machine-' + npub + '" title="פתח שיחה">' +
    avatarHtml(contact.npub, contact.name) +
    '<span class="machine-body">' +
      '<span class="machine-head"><bdi class="machine-name">' + escapeHtml(contact.name) + '</bdi>' +
        machineStateHtml(open, open ? "חיבור פתוח" : "מנותק") + '</span>' +
      machineWorkHtml(contact.npub) +
      '<span class="machine-meta">' + trust + tagPillsHtml(contact.tags) + pending + '</span>' +
      '<span class="machine-time">' + last + '</span>' +
    '</span></button>';
}

function renderMachines() {
  patchHtml(byId("swarmMachines"), ownMachineHtml() + state.contacts.map(peerMachineHtml).join(""));

  const waiting = pendingApprovals();
  byId("swarmPendingNotice").hidden = waiting === 0;
  byId("swarmPendingText").textContent = waiting === 1
    ? "הודעה אחת מחכה לאישור שלך. משימה תופיע בלוח רק אחרי שתאשר אותה"
    : waiting + " הודעות מחכות לאישור שלך. משימה תופיע בלוח רק אחרי שתאשר אותה";
}

// Mirrors the server's rule for who receives a broadcast, so the sender sees it up front.
function broadcastRecipients() {
  const tag = byId("swarmTagInput").value.trim().toLowerCase();
  const withColleagues = byId("swarmIncludeColleagues").checked;
  return state.contacts.filter((c) =>
    !c.blocked &&
    (withColleagues || c.trust === "TRUSTED_SWARM") &&
    (!tag || c.tags.some((t) => t.toLowerCase() === tag))
  );
}

function renderTaskComposer() {
  const tags = [...new Set(state.contacts.flatMap((c) => c.tags))].sort();
  patchHtml(byId("swarmTagOptions"), tags.map((t) => '<option value="' + escapeHtml(t) + '"></option>').join(""));

  const recipients = broadcastRecipients();
  const line = byId("swarmRecipients");
  line.classList.toggle("none", !recipients.length || !state.connectionEnabled);
  if (!state.connectionEnabled) line.textContent = "הצומת מנותק, אי אפשר לשדר";
  else if (!recipients.length) line.textContent = "אין מחשב שיקבל את המשימה. שדרג איש קשר ל-SWARM או סמן גם עמיתים";
  else patchHtml(line, "תישלח אל " + recipients.map((c) => "<bdi>" + escapeHtml(c.name) + "</bdi>").join(", "));
  if (!recipients.length || !state.connectionEnabled) line._html = null;

  const hasText = byId("swarmTaskInput").value.trim() !== "";
  // Options stay in view while there is a draft, so nobody sends to the wrong machines.
  byId("swarmComposer").classList.toggle("open", hasText);
  byId("btnBroadcastTask").disabled = !hasText || !recipients.length || !state.connectionEnabled || inFlight.has("broadcast");
}

function growTaskInput() {
  const input = byId("swarmTaskInput");
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 240) + "px";
}

async function broadcastNewTask() {
  const input = byId("swarmTaskInput");
  const payload = input.value.trim();
  await run("broadcast", "המשימה לא שודרה", async () => {
    byId("btnBroadcastTask").disabled = true;
    const res = await api("/api/swarm/broadcast", {
      method: "POST",
      body: JSON.stringify({
        payload,
        tag: byId("swarmTagInput").value.trim() || undefined,
        includeColleagues: byId("swarmIncludeColleagues").checked,
      }),
    });
    if (input.value.trim() === payload) input.value = "";
    growTaskInput();
    const failed = res.failedPeers.map((p) => p.name).join(", ");
    showToast("המשימה נשלחה אל " + res.sentTo.map((p) => p.name).join(", ") + (failed ? ". לא הגיעה אל " + failed : ""));
    await refreshState();
  });
  renderTaskComposer();
}

byId("swarmMachines").addEventListener("click", (e) => {
  const peer = e.target.closest("[data-open-peer]");
  if (peer) openPeer(peer.getAttribute("data-open-peer"));
});
byId("btnOpenPending").addEventListener("click", () => {
  const waiting = state.contacts.find((c) => c.quarantinedCount > 0);
  if (waiting) openPeer(waiting.npub);
});
byId("swarmComposer").addEventListener("submit", (e) => {
  e.preventDefault();
  // Ctrl+Enter also lands here, and must obey the same rules as the button.
  if (!byId("btnBroadcastTask").disabled) void broadcastNewTask();
});
byId("swarmComposer").addEventListener("input", () => {
  growTaskInput();
  if (state) renderTaskComposer();
});
byId("swarmTaskInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) byId("swarmComposer").requestSubmit();
});
`;
