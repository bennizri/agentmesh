/** Browser script, part 12: live updates and first load. Must stay last. */
export const EVENTS_SCRIPT = String.raw`
let activeEventSource = null;
function connectEvents() {
  if (activeEventSource) {
    try { activeEventSource.close(); } catch {}
  }
  const es = new EventSource("/api/events?token=" + encodeURIComponent(API_TOKEN));
  activeEventSource = es;
  es.addEventListener("message", () => refreshState());
  es.addEventListener("quarantined", () => {
    showToast("הודעה חדשה מחכה לאישור שלך");
    refreshState();
  });
  es.addEventListener("paired", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast("חיבור חדש נפתח עם " + d.contact.name);
    } catch {}
    refreshState();
  });
  es.addEventListener("pair_accepted", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast(d.contact.name + " אישר את החיבור");
    } catch {}
    refreshState();
  });
  es.addEventListener("autopilot_replied", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast("AI ענה אוטומטית אל " + d.recipientName);
    } catch {}
    refreshState();
  });
  es.addEventListener("autopilot_error", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast("שגיאת אוטופיילוט: " + d.error);
    } catch {}
  });
  es.addEventListener("state_changed", () => refreshState());
  es.onerror = () => {
    try { es.close(); } catch {}
    // refreshState never throws, so this keeps retrying until the server is back.
    setTimeout(() => refreshState().then(connectEvents), 1500);
  };
}

// Safety net: keep UI fresh even if browser throttles background SSE streams
setInterval(() => {
  if (document.visibilityState === "visible") {
    refreshState().catch(() => {});
  }
}, 2500);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    refreshState().catch(() => {});
  }
});

// A restarted server reloads the page. Unsent text comes back afterwards.
function saveDraftsForReload() {
  const drafts = { task: byId("swarmTaskInput").value, chats: [...chatDrafts], results: [...doneDrafts] };
  try { sessionStorage.setItem("agentmesh-drafts", JSON.stringify(drafts)); } catch {}
}

function restoreDraftsAfterReload() {
  try {
    const drafts = JSON.parse(sessionStorage.getItem("agentmesh-drafts") || "null");
    sessionStorage.removeItem("agentmesh-drafts");
    if (!drafts) return;
    byId("swarmTaskInput").value = drafts.task;
    drafts.chats.forEach(([npub, text]) => chatDrafts.set(npub, text));
    drafts.results.forEach(([threadId, text]) => doneDrafts.set(threadId, text));
  } catch {}
}

let savedView = "chat";
try { savedView = localStorage.getItem("agentmesh-view") || "chat"; } catch {}
readViewFromUrl(savedView);
updateUrl(false);
restoreDraftsAfterReload();
growTaskInput();
refreshState().then(connectEvents);
`;
