/** Browser script, part 2: state refresh loop, view switch, top bar and node switches. */
export const SHELL_SCRIPT = String.raw`
let serverReachable = true;

// Never throws: a lost local server shows in the strip, and the next poll retries.
async function refreshState() {
  if (refreshInFlight) {
    refreshQueued = true;
    return;
  }
  refreshInFlight = true;
  try {
    const next = await api("/api/state").catch(() => null);
    serverReachable = next !== null;
    if (next) state = next;
    if (state) await renderAll();
    renderConnectionStrip();
  } finally {
    refreshInFlight = false;
    if (refreshQueued) {
      refreshQueued = false;
      void refreshState();
    }
  }
}

async function renderAll() {
  renderTopbar();
  renderSidebar();
  renderBoard();
  renderActiveInvites();
  renderHealth();
  await renderConversation();
}

function renderConnectionStrip() {
  const nodeOnline = !state || state.connectionEnabled;
  byId("offlineStrip").style.display = serverReachable && nodeOnline ? "none" : "flex";
  byId("offlineText").textContent = serverReachable
    ? "הצומת מנותק. אף הודעה לא נכנסת ולא יוצאת, גם לא מהסוכנים שלך"
    : "אין קשר ל-AgentMesh במחשב הזה. המסך לא מתעדכן, ומנסים להתחבר שוב";
}

async function renderConversation() {
  if (selectedNpub && !state.contacts.some((c) => c.npub === selectedNpub)) {
    selectedNpub = null;
    updateUrl(false);
    showToast("איש הקשר לא נמצא ברשימה");
  }
  byId("chatView").classList.toggle("has-peer", Boolean(selectedNpub));
  if (selectedNpub) await loadMessages(selectedNpub);
  else renderWelcome();
}

function showView(view) {
  currentView = view === "swarm" ? "swarm" : "chat";
  const isBoard = currentView === "swarm";
  byId("boardView").hidden = !isBoard;
  byId("chatView").hidden = isBoard;
  byId(isBoard ? "btnViewChat" : "btnSwarmBoard").removeAttribute("aria-current");
  byId(isBoard ? "btnSwarmBoard" : "btnViewChat").setAttribute("aria-current", "page");
  try { localStorage.setItem("agentmesh-view", currentView); } catch {}
  if (isBoard) hideNeedlessFolds();
  else scrollChatIfPinned();
}

// The address always names the open screen, so Back, reload and links work.
function updateUrl(addToHistory) {
  const peerHash = selectedNpub ? "#peer=" + encodeURIComponent(selectedNpub) : "";
  const hash = currentView === "swarm" ? "#swarm" : peerHash;
  if (hash === window.location.hash) return;
  const url = window.location.pathname + hash;
  if (addToHistory) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

function goToView(view) {
  showView(view);
  updateUrl(true);
}

function openPeer(npub) {
  selectedNpub = npub;
  goToView("chat");
  renderSidebar();
  void renderConversation();
  if (byId("btnChatBack").offsetParent) byId("btnChatBack").focus();
}

function closePeer() {
  const previous = selectedNpub;
  selectedNpub = null;
  goToView("chat");
  renderSidebar();
  void renderConversation();
  byId("contactList").querySelector('[data-select="' + CSS.escape(previous || "") + '"]')?.focus();
}

function peerFromHash(hash) {
  try { return decodeURIComponent(hash.slice("#peer=".length)); } catch { return null; }
}

function readViewFromUrl(fallback) {
  const hash = window.location.hash || "";
  selectedNpub = hash.startsWith("#peer=") ? peerFromHash(hash) : null;
  if (hash === "#swarm") showView("swarm");
  else showView(hash ? "chat" : fallback);
}

function pendingApprovals() {
  return state.contacts.reduce((sum, c) => sum + c.quarantinedCount, 0);
}

function renderTopbar() {
  byId("myName").textContent = state.node.name;
  byId("myNpubText").textContent = shortNpub(state.node.npub);
  patchHtml(byId("myQrFrame"), state.node.npubQrSvg || "");
  byId("myQrNpubFull").textContent = state.node.npub;
  byId("contactCount").textContent = String(state.contacts.length);
  renderNodeSwitches();
  renderTopbarBadges();
}

function renderNodeSwitches() {
  const online = state.connectionEnabled;
  const master = byId("masterSwitch");
  master.className = "master-switch " + (online ? "online" : "offline");
  master.setAttribute("aria-checked", String(online));
  byId("masterSwitchKnob").className = "switch " + (online ? "on" : "off-red");
  byId("masterLabel").textContent = online ? "מחובר" : "מנותק";

  byId("btnReplyAsk").setAttribute("aria-pressed", String(!state.autopilotEnabled));
  byId("btnReplyAuto").setAttribute("aria-pressed", String(state.autopilotEnabled));
}

function renderTopbarBadges() {
  const relays = state.relayStatus;
  const connected = relays.filter((r) => r.connected).length;
  byId("relaySummary").textContent = connected + "/" + relays.length + " שרתים";
  byId("relayDot").className = "pulse-dot " + (state.connectionEnabled && connected > 0 ? "" : "off");

  const failed = state.health?.autopilot?.failed || 0;
  const active = state.tasks.filter((t) => t.status !== "DONE").length;
  const pending = pendingApprovals();
  setPill("pendingGlobalPill", pending > 0 ? pending + " לאישור" : "");
  setPill("failedJobsBadge", failed > 0 ? "כשלי AI: " + failed : "");
  setPill("swarmCountPill", active > 0 ? String(active) : "");
}

byId("btnViewChat").addEventListener("click", () => goToView("chat"));
byId("btnSwarmBoard").addEventListener("click", () => goToView("swarm"));
byId("btnChatBack").addEventListener("click", closePeer);
window.addEventListener("popstate", () => {
  readViewFromUrl("chat");
  void refreshState();
});

function setAutoReply(enabled) {
  if (enabled === state.autopilotEnabled) return;
  void run("autopilot", "הבחירה לא נשמרה", async () => {
    await api("/api/autopilot", { method: "POST", body: JSON.stringify({ enabled }) });
    showToast(enabled ? "מעכשיו ה-AI עונה לעמיתים בשמך" : "מעכשיו תשובה נשלחת רק אחרי אישור שלך");
    await refreshState();
  });
}
byId("btnReplyAsk").addEventListener("click", () => setAutoReply(false));
byId("btnReplyAuto").addEventListener("click", () => setAutoReply(true));

byId("masterSwitch").addEventListener("click", () => run("connection", "המתג לא השתנה", async () => {
  const next = !state.connectionEnabled;
  await api("/api/connection", { method: "POST", body: JSON.stringify({ enabled: next }) });
  showToast(next ? "החיבור הופעל מחדש" : "הצומת נותק. אף הודעה לא עוברת");
  await refreshState();
}));
`;
