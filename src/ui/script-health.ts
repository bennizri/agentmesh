/** Browser script, part 11: node health, failed AI jobs, relays and AI provider. */
export const HEALTH_SCRIPT = String.raw`
function renderHealth() {
  patchHtml(byId("relaysList"), state.relayStatus.map((r) =>
    '<div class="invite-item"><span class="mono ltr">' + escapeHtml(r.url) + '</span>' +
      '<span class="pill ' + (r.connected ? "pill-swarm" : "pill-blocked") + '">' + (r.connected ? "מחובר" : "מנותק") + '</span></div>'
  ).join(""));
  if (state.health) {
    renderHealthMetrics(state.health);
    renderFailedJobs(state.health.autopilot.recentFailures || []);
    renderProviderForm();
  }
}

function renderHealthMetrics(h) {
  const tile = (value, label, color) =>
    '<div class="metric-tile"><span class="metric-val"' + (color ? ' style="color:var(--' + color + ')"' : "") + '>' + value + '</span>' +
    '<span class="metric-lbl">' + label + '</span></div>';
  patchHtml(byId("healthMetrics"),
    tile(h.totalMessages, "הודעות") +
    tile(h.quarantinedCount, "בהסגר", h.quarantinedCount > 0 ? "amber" : "") +
    tile(h.autopilot.sent, "נענו על ידי AI") +
    tile(h.autopilot.failed, "כשלי AI", h.autopilot.failed > 0 ? "rose" : ""));

  const inQueue = (h.autopilot.claimed || 0) + (h.autopilot.answered || 0);
  const quota = state.security?.maxAutopilotRepliesPerDayPerPeer ?? 30;
  const last = (ts) => (ts ? fmtTime(ts) : "אין");
  patchHtml(byId("healthQuotaRow"),
    '<span>בתור עכשיו ' + inQueue + ', עד ' + quota + ' תשובות ביום לכל איש קשר</span>' +
    '<span class="contact-time">נכנסה ' + last(h.lastInboundAt) + ' · יצאה ' + last(h.lastOutboundAt) + '</span>');
}

function failedJobHtml(job) {
  const peer = state.contacts.find((c) => c.npub === job.peerNpub);
  const who = peer ? peer.name : shortNpub(job.peerNpub);
  return '<div class="invite-item stacked"><div class="contact-row">' +
      '<span><bdi>' + escapeHtml(who) + '</bdi>, ניסיונות: ' + job.attempts + '</span>' +
      '<button type="button" class="btn-small" data-retry-job="' + escapeHtml(job.messageId) + '" data-focus="retry-' + escapeHtml(job.messageId) + '">נסה שוב</button></div>' +
    '<div class="error-text user-text" dir="auto">' + escapeHtml(job.lastError || "Unknown error") + '</div></div>';
}

function renderFailedJobs(failures) {
  byId("healthFailuresSection").style.display = failures.length ? "flex" : "none";
  patchHtml(byId("healthFailuresList"), failures.map(failedJobHtml).join(""));
}

byId("healthFailuresList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-retry-job]");
  if (!btn) return;
  try {
    await api("/api/autopilot/retry/" + encodeURIComponent(btn.getAttribute("data-retry-job")), { method: "POST" });
    showToast(state.autopilotEnabled ? "המשימה חזרה לתור ה-AI" : "ה-AI מכין הצעה. היא תופיע בשיחה");
    await refreshState();
  } catch (err) {
    showToast("שגיאה: " + err.message);
  }
});

function syncProviderFieldVisibility() {
  const kind = byId("providerSelect").value;
  byId("providerOpenAiFields").style.display = kind === "openai" ? "grid" : "none";
  byId("providerCustomField").style.display = kind === "custom" ? "flex" : "none";
  const detected = (state?.availableProviders || []).find((p) => p.kind === kind);
  const hint = byId("providerStatusHint");
  if (detected) {
    hint.textContent = (detected.available ? "זמין: " : "לא זמין: ") + detected.detail;
    hint.style.color = detected.available ? "var(--emerald)" : "var(--amber)";
  }
}

let providerFormInitialized = false;
function renderProviderForm() {
  if (!state?.autopilotConfig) return;
  if (!providerFormInitialized) {
    providerFormInitialized = true;
    byId("providerSelect").value = state.autopilotConfig.provider || "claude";
    byId("providerModel").value = state.autopilotConfig.model || "";
    byId("providerBaseUrl").value = state.autopilotConfig.baseUrl || "";
    byId("providerApiKeyEnv").value = state.autopilotConfig.apiKeyEnv || "";
    byId("providerCustomCmd").value = state.autopilotConfig.customCommand || "";
  }
  syncProviderFieldVisibility();
}

byId("providerSelect").addEventListener("change", syncProviderFieldVisibility);
byId("btnSaveProvider").addEventListener("click", async () => {
  try {
    await api("/api/autopilot", {
      method: "POST",
      body: JSON.stringify({
        provider: byId("providerSelect").value,
        model: byId("providerModel").value,
        baseUrl: byId("providerBaseUrl").value,
        apiKeyEnv: byId("providerApiKeyEnv").value,
        customCommand: byId("providerCustomCmd").value,
      }),
    });
    providerFormInitialized = false;
    showToast("ספק ה-AI נשמר");
    await refreshState();
  } catch (err) {
    showToast("שגיאה: " + err.message);
  }
});
`;
