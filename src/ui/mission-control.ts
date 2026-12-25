export const MISSION_CONTROL_CSS = `
  /* ── BIDI READABILITY (FIX ENGLISH PUNCTUATION IN RTL UI) ─── */
  .bubble-body,
  .quarantine-payload,
  .task-title,
  .task-result {
    unicode-bidi: plaintext;
    text-align: start;
  }

  /* ── TOPBAR VIEW SWITCHER ─────────────────────────────────── */
  .view-switcher {
    display: inline-flex;
    align-items: center;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 11px;
    padding: 3px;
    gap: 3px;
  }
  .view-tab {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    padding: 6px 12px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    transition: all 0.15s ease;
    box-shadow: none;
  }
  .view-tab:hover { color: var(--text); background: var(--surface-hover); }
  .view-tab.active {
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }
  .view-tab.active.swarm-tab {
    background: var(--accent);
    color: #fff;
  }
  .view-tab.active.swarm-tab .pill {
    background: rgba(255,255,255,0.22);
    color: #fff;
    border-color: transparent;
  }

  /* ── MISSION CONTROL SWARM WORKSPACE ──────────────────────── */
  .swarm-workspace {
    flex: 1;
    display: none;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg-canvas);
    background-image: radial-gradient(var(--canvas-dot) 1px, transparent 1px);
    background-size: 22px 22px;
  }
  .swarm-workspace.active { display: flex; }

  .swarm-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 20px 24px 28px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    max-width: 1360px;
    width: 100%;
    margin: 0 auto;
  }

  .swarm-hero {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .swarm-hero h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.02em;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .swarm-hero p {
    margin: 3px 0 0;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .fleet-strip {
    display: flex;
    gap: 10px;
    overflow-x: auto;
    padding-bottom: 4px;
  }
  .fleet-card {
    flex: 0 0 auto;
    min-width: 195px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 11px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    box-shadow: var(--shadow-sm);
    cursor: pointer;
    transition: border-color 0.15s, transform 0.15s;
  }
  .fleet-card:hover { border-color: var(--accent-border); transform: translateY(-1px); }
  .fleet-card.is-self { cursor: default; border-color: var(--accent-border); background: var(--accent-soft); }
  .fleet-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .fleet-name { font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
  .fleet-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--emerald-bright); flex-shrink: 0; }
  .fleet-dot.off { background: var(--rose); }
  .fleet-tags { display: flex; gap: 4px; flex-wrap: wrap; }
  .tag-chip {
    font-size: 10.5px;
    font-family: var(--mono);
    padding: 2px 7px;
    border-radius: 99px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .swarm-composer-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 16px;
    box-shadow: var(--shadow-sm);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .swarm-composer-row {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
  .swarm-task-input {
    flex: 1 1 320px;
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-radius: 11px;
    padding: 10px 14px;
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
    outline: none;
  }
  .swarm-task-input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  .swarm-tag-input {
    flex: 0 1 230px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 9px 12px;
    color: var(--text);
    font-size: 12.5px;
    outline: none;
  }

  /* ── 3-COLUMN KANBAN BOARD ────────────────────────────────── */
  .kanban-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
    align-items: start;
  }
  @media (max-width: 980px) {
    .kanban-grid { grid-template-columns: 1fr; }
  }
  .kanban-col {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 240px;
    box-shadow: var(--shadow-sm);
  }
  .kanban-col-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--border);
  }
  .kanban-col-title {
    font-size: 13.5px;
    font-weight: 800;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .kanban-col-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .kanban-empty {
    text-align: center;
    padding: 26px 12px;
    font-size: 12.5px;
    color: var(--text-muted);
    border: 1px dashed var(--border);
    border-radius: 12px;
  }

  .task-card {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    transition: border-color 0.15s;
  }
  .task-card:hover { border-color: var(--border-strong); }
  .task-card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
    font-size: 11px;
    color: var(--text-secondary);
  }
  .task-title {
    font-size: 13px;
    line-height: 1.5;
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .task-result {
    font-size: 12px;
    line-height: 1.45;
    color: var(--emerald);
    background: var(--emerald-soft);
    border: 1px solid var(--emerald-border);
    border-radius: 9px;
    padding: 8px 10px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .task-card-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 4px;
    border-top: 1px solid var(--border);
  }
  .task-owner { font-size: 11.5px; color: var(--text-secondary); }
  .task-owner b { color: var(--text); }

  /* ── CUSTOM IN-APP DIALOG (REPLACES UGLY BROWSER POPUPS) ──── */
  .dialog-icon {
    width: 40px;
    height: 40px;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 19px;
    background: var(--accent-soft);
    color: var(--accent);
    flex-shrink: 0;
  }
  .dialog-icon.danger { background: var(--rose-soft); color: var(--rose); }
  .dialog-icon.success { background: var(--emerald-soft); color: var(--emerald); }
  .dialog-body {
    font-size: 13.5px;
    line-height: 1.6;
    color: var(--text-secondary);
    margin: 0;
  }
  .dialog-textarea {
    width: 100%;
    min-height: 82px;
    resize: vertical;
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-radius: 11px;
    padding: 10px 12px;
    color: var(--text);
    font-family: var(--font);
    font-size: 13.5px;
    outline: none;
  }
  .dialog-textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
`;

export const MISSION_CONTROL_HTML = `
    <!-- SWARM MISSION CONTROL WORKSPACE -->
    <section class="swarm-workspace" id="swarmWorkspace">
      <div class="swarm-scroll">
        <div class="swarm-hero">
          <div>
            <h2>⚡ Swarm Mission Control</h2>
            <p>שדר משימות למנהלים המחוברים — כל מנהל תופס משימה, מפצל לסוכנים שלו, ומסנכרן תוצאות בזמן אמת.</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" id="btnCopyManagerPrompt" title="העתק הוראות מוכנות להדבקה לסוכן המנהל">📋 העתק הוראות למנהל</button>
          </div>
        </div>

        <div class="fleet-strip" id="swarmFleetStrip"></div>

        <div class="swarm-composer-card">
          <div class="swarm-composer-row">
            <input id="swarmTaskInput" class="swarm-task-input" type="text" dir="auto" placeholder="משימה חדשה ל-Swarm — למשל: בנה את מערכת הבוס והאנימציות ב-branch נפרד..." />
            <input id="swarmTagInput" class="swarm-tag-input" type="text" placeholder="תג סינון (אופציונלי, למשל backend)" />
            <button type="button" class="btn-primary" id="btnBroadcastTask" style="padding:10px 16px;">⚡ שדר משימה</button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--text-secondary);">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
              <input id="swarmIncludeColleagues" type="checkbox" />
              כלול גם עמיתים (COLLEAGUE) — למשל המחשב של גל
            </label>
            <span>ברירת מחדל: משדר רק למכשירים שלך (TRUSTED_SWARM)</span>
          </div>
        </div>

        <div class="kanban-grid">
          <div class="kanban-col">
            <div class="kanban-col-head">
              <span class="kanban-col-title">📥 פתוחות (OPEN)</span>
              <span class="pill pill-unread" id="kanbanOpenCount">0</span>
            </div>
            <div class="kanban-col-list" id="kanbanOpenList"></div>
          </div>

          <div class="kanban-col">
            <div class="kanban-col-head">
              <span class="kanban-col-title">⚙️ בעבודה (CLAIMED)</span>
              <span class="pill pill-colleague" id="kanbanClaimedCount">0</span>
            </div>
            <div class="kanban-col-list" id="kanbanClaimedList"></div>
          </div>

          <div class="kanban-col">
            <div class="kanban-col-head">
              <span class="kanban-col-title">✅ הושלמו (DONE)</span>
              <span class="pill pill-swarm" id="kanbanDoneCount">0</span>
            </div>
            <div class="kanban-col-list" id="kanbanDoneList"></div>
          </div>
        </div>
      </div>
    </section>
`;

export const CUSTOM_DIALOG_HTML = `
<!-- CUSTOM IN-APP DIALOG MODAL (NO NATIVE BROWSER CONFIRM/PROMPT) -->
<div class="modal-backdrop" id="appDialogModal">
  <div class="modal" style="max-width:440px;">
    <div style="display:flex;align-items:flex-start;gap:12px;">
      <div class="dialog-icon" id="appDialogIcon">⚡</div>
      <div style="flex:1;min-width:0;">
        <h3 id="appDialogTitle" style="margin:0 0 6px;font-size:16.5px;">אישור</h3>
        <p class="dialog-body" id="appDialogBody"></p>
      </div>
    </div>
    <textarea class="dialog-textarea" id="appDialogInput" dir="auto" style="display:none;"></textarea>
    <div class="modal-footer">
      <button type="button" id="appDialogCancel">ביטול</button>
      <button type="button" class="btn-primary" id="appDialogConfirm">אישור</button>
    </div>
  </div>
</div>
`;

export const MISSION_CONTROL_SCRIPT = `
let activeMainView = "chat";
try {
  const savedView = localStorage.getItem("agentmesh-view");
  if (savedView === "swarm" || savedView === "chat") activeMainView = savedView;
} catch {}

function setMainView(view) {
  activeMainView = view === "swarm" ? "swarm" : "chat";
  try { localStorage.setItem("agentmesh-view", activeMainView); } catch {}
  const isSwarm = activeMainView === "swarm";
  document.getElementById("chatPane").style.display = isSwarm ? "none" : "flex";
  document.getElementById("swarmWorkspace").classList.toggle("active", isSwarm);
  document.getElementById("tabViewChat").classList.toggle("active", !isSwarm);
  document.getElementById("tabViewSwarm").classList.toggle("active", isSwarm);
}

const appDialogModal = document.getElementById("appDialogModal");
let pendingDialogResolve = null;

function closeAppDialog(value) {
  appDialogModal.classList.remove("open");
  const resolve = pendingDialogResolve;
  pendingDialogResolve = null;
  if (resolve) resolve(value);
}

function openAppDialog(opts) {
  return new Promise((resolve) => {
    pendingDialogResolve = resolve;
    const iconEl = document.getElementById("appDialogIcon");
    iconEl.textContent = opts.icon || "⚡";
    iconEl.className = "dialog-icon" + (opts.variant ? " " + opts.variant : "");
    document.getElementById("appDialogTitle").textContent = opts.title || "אישור";
    document.getElementById("appDialogBody").textContent = opts.body || "";

    const inputEl = document.getElementById("appDialogInput");
    if (opts.withInput) {
      inputEl.style.display = "block";
      inputEl.value = opts.inputDefault || "";
      inputEl.placeholder = opts.inputPlaceholder || "";
    } else {
      inputEl.style.display = "none";
      inputEl.value = "";
    }

    const confirmBtn = document.getElementById("appDialogConfirm");
    confirmBtn.textContent = opts.confirmLabel || "אישור";
    confirmBtn.className =
      opts.variant === "danger"
        ? "btn-danger-soft"
        : (opts.variant === "success" ? "btn-emerald" : "btn-primary");

    appDialogModal.classList.add("open");
    if (opts.withInput) setTimeout(() => inputEl.focus(), 40);
  });
}

document.getElementById("appDialogCancel").onclick = () => closeAppDialog(null);
document.getElementById("appDialogConfirm").onclick = () => {
  const inputEl = document.getElementById("appDialogInput");
  closeAppDialog(inputEl.style.display === "block" ? inputEl.value : true);
};
appDialogModal.addEventListener("click", (e) => {
  if (e.target === appDialogModal) closeAppDialog(null);
});

document.getElementById("tabViewChat").onclick = () => setMainView("chat");
document.getElementById("tabViewSwarm").onclick = () => setMainView("swarm");
setMainView(activeMainView);

function renderFleetStrip() {
  const wrap = document.getElementById("swarmFleetStrip");
  if (!wrap || !state) return;
  const selfTags = (state.node.tags || []).map((t) => '<span class="tag-chip">#' + escapeHtml(t) + '</span>').join("");
  const selfCard =
    '<div class="fleet-card is-self">' +
      '<div class="fleet-card-top">' +
        '<span class="fleet-name"><span class="fleet-dot ' + (state.connectionEnabled ? "" : "off") + '"></span>' + escapeHtml(state.node.name) + ' (אתה)</span>' +
        '<span class="pill pill-swarm">HUB</span>' +
      '</div>' +
      '<div class="fleet-tags">' + (selfTags || '<span class="tag-chip">coordinator</span>') + '</div>' +
    '</div>';

  const peerCards = (state.contacts || []).map((c) => {
    const tags = (c.tags || []).map((t) => '<span class="tag-chip">#' + escapeHtml(t) + '</span>').join("");
    const trustPill = c.trust === "TRUSTED_SWARM"
      ? '<span class="pill pill-swarm">SWARM</span>'
      : '<span class="pill pill-colleague">עמית</span>';
    return '<div class="fleet-card" data-fleet-peer="' + escapeHtml(c.npub) + '">' +
      '<div class="fleet-card-top">' +
        '<span class="fleet-name"><span class="fleet-dot ' + (c.blocked ? "off" : "") + '"></span>' + escapeHtml(c.name) + '</span>' +
        trustPill +
      '</div>' +
      '<div class="fleet-tags">' +
        (tags || '<span class="tag-chip">' + (c.blocked ? "מנותק" : "מוכן") + '</span>') +
        (c.quarantinedCount > 0 ? '<span class="pill pill-quarantine">' + c.quarantinedCount + ' לאישור</span>' : "") +
      '</div>' +
    '</div>';
  }).join("");

  wrap.innerHTML = selfCard + peerCards;
  wrap.querySelectorAll("[data-fleet-peer]").forEach((card) => {
    card.addEventListener("click", () => {
      selectedNpub = card.getAttribute("data-fleet-peer");
      setMainView("chat");
      renderSidebar();
      loadMessages(selectedNpub);
    });
  });
}

function buildTaskCardHtml(t) {
  const owner = t.claimedByName || (t.claimedByNpub ? shortNpub(t.claimedByNpub) : "פנויה לתפיסה");
  const creator = t.creatorName || shortNpub(t.creatorNpub);
  const tagHtml = t.targetTag ? '<span class="tag-chip">#' + escapeHtml(t.targetTag) + '</span>' : "";
  const actionBtn =
    t.status === "OPEN"
      ? '<button class="btn-emerald" style="padding:5px 11px;font-size:11.5px;" data-claim-task="' + escapeHtml(t.threadId) + '">תפוס (CLAIM)</button>'
      : (t.status === "CLAIMED"
          ? '<button class="btn-primary" style="padding:5px 11px;font-size:11.5px;" data-done-task="' + escapeHtml(t.threadId) + '">סמן DONE</button>'
          : '<span style="font-size:11px;color:var(--emerald);font-weight:600;">✓ הושלם</span>');

  return '<div class="task-card">' +
    '<div class="task-card-meta">' +
      '<div style="display:flex;align-items:center;gap:6px;">' + tagHtml + '<span>מאת <b>' + escapeHtml(creator) + '</b></span></div>' +
      '<span style="font-family:var(--mono);">' + fmtTime(t.updatedAt) + '</span>' +
    '</div>' +
    '<div class="task-title" dir="auto">' + escapeHtml(t.title) + '</div>' +
    (t.result ? '<div class="task-result" dir="auto">' + escapeHtml(t.result) + '</div>' : "") +
    '<div class="task-card-footer">' +
      '<span class="task-owner">אחראי: <b>' + escapeHtml(owner) + '</b></span>' +
      actionBtn +
    '</div>' +
  '</div>';
}

function renderSwarmTasks() {
  renderFleetStrip();
  const tasks = state?.tasks || [];
  const openTasks = tasks.filter((t) => t.status === "OPEN");
  const claimedTasks = tasks.filter((t) => t.status === "CLAIMED");
  const doneTasks = tasks.filter((t) => t.status === "DONE");

  document.getElementById("kanbanOpenCount").textContent = String(openTasks.length);
  document.getElementById("kanbanClaimedCount").textContent = String(claimedTasks.length);
  document.getElementById("kanbanDoneCount").textContent = String(doneTasks.length);

  document.getElementById("kanbanOpenList").innerHTML = openTasks.length
    ? openTasks.map(buildTaskCardHtml).join("")
    : '<div class="kanban-empty">אין משימות פתוחות כרגע.<br/>שדר משימה למעלה כדי להתחיל!</div>';

  document.getElementById("kanbanClaimedList").innerHTML = claimedTasks.length
    ? claimedTasks.map(buildTaskCardHtml).join("")
    : '<div class="kanban-empty">אף סוכן לא תפס משימה כרגע.</div>';

  document.getElementById("kanbanDoneList").innerHTML = doneTasks.length
    ? doneTasks.map(buildTaskCardHtml).join("")
    : '<div class="kanban-empty">משימות שיסתיימו יופיעו כאן עם התוצאה.</div>';

  const root = document.getElementById("swarmWorkspace");
  root.querySelectorAll("[data-claim-task]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await api("/api/swarm/tasks/" + encodeURIComponent(btn.getAttribute("data-claim-task")) + "/claim", { method: "POST" });
        showToast("תפסת את המשימה! שאר הסוכנים עודכנו.");
        await refreshState();
      } catch (err) {
        showToast("שגיאה: " + err.message);
      }
    });
  });

  root.querySelectorAll("[data-done-task]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const result = await openAppDialog({
        icon: "✅",
        variant: "success",
        title: "סיום משימת Swarm",
        body: "כתוב סיכום קצר של מה שבוצע (כולל שם branch או PR אם יש):",
        withInput: true,
        inputDefault: "המשימה הושלמה בהצלחה",
        inputPlaceholder: "למשל: הבוס הושלם ב-branch feat/boss, כל הבדיקות עברו",
        confirmLabel: "סמן כהושלם (DONE)",
      });
      if (!result || typeof result !== "string" || !result.trim()) return;
      try {
        await api("/api/swarm/tasks/" + encodeURIComponent(btn.getAttribute("data-done-task")) + "/done", {
          method: "POST",
          body: JSON.stringify({ result: result.trim() }),
        });
        showToast("המשימה סומנה כהושלמה!");
        await refreshState();
      } catch (err) {
        showToast("שגיאה: " + err.message);
      }
    });
  });
}
`;
