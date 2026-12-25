/** Browser script, part 9: creating, copying and revoking invites. */
export const INVITES_SCRIPT = String.raw`
function inviteItemHtml(inv) {
  const minsLeft = Math.max(1, Math.round((inv.expiresAt - Date.now()) / 60000));
  const label = escapeHtml(inv.label || inv.code.slice(0, 8));
  const code = escapeHtml(inv.code);
  return '<div class="invite-item">' +
    '<span><bdi>' + label + '</bdi> · <bdi>' + escapeHtml(inv.defaultTrust) + '</bdi> · עוד ' + minsLeft + ' דק׳</span>' +
    '<button type="button" class="btn-danger-soft btn-small" aria-label="בטל את ההזמנה של ' + label + '" data-revoke="' + code + '" data-focus="revoke-' + code + '">בטל</button>' +
  '</div>';
}

function renderActiveInvites() {
  byId("activeInvitesSection").style.display = state.activeInvites.length ? "flex" : "none";
  patchHtml(byId("activeInvitesWrap"), state.activeInvites.map(inviteItemHtml).join(""));
}

byId("activeInvitesWrap").addEventListener("click", (e) => {
  const code = e.target.closest("[data-revoke]")?.getAttribute("data-revoke");
  if (!code) return;
  void run("revoke:" + code, "ההזמנה לא בוטלה", async () => {
    await api("/api/invites/" + encodeURIComponent(code), { method: "DELETE" });
    showToast("קישור ההזמנה בוטל");
    await refreshState();
  });
});

function copyText(text, message) {
  return run("copy", "ההעתקה נכשלה, אפשר לסמן ולהעתיק ידנית", async () => {
    await navigator.clipboard.writeText(text);
    showToast(message);
  });
}

byId("btnCopyMyNpub").onclick = () => copyText(state.node.npub, "ה-npub שלך הועתק");

document.querySelectorAll(".trust-option").forEach((opt) => {
  opt.addEventListener("click", () => {
    document.querySelectorAll(".trust-option").forEach((o) => {
      o.classList.toggle("selected", o === opt);
      o.setAttribute("aria-pressed", String(o === opt));
    });
    selectedInviteTrust = opt.getAttribute("data-trust");
  });
});

byId("invReqApproval").addEventListener("change", (e) => {
  byId("invReqApprovalKnob").className = "switch " + (e.target.checked ? "on" : "");
});

byId("btnGenerateInvite").addEventListener("click", () => run("invite", "הקישור לא נוצר", async () => {
  const res = await api("/api/invites", {
    method: "POST",
    body: JSON.stringify({
      label: byId("invLabel").value,
      trust: selectedInviteTrust,
      ttlMinutes: Number(byId("invTtl").value),
      requireApproval: byId("invReqApproval").checked,
    }),
  });
  lastQrSvg = res.qrSvg || "";
  byId("generatedQrFrame").innerHTML = lastQrSvg;
  byId("generatedInviteText").textContent = res.link;
  byId("generatedInviteWrap").style.display = "flex";
  if (res.skippedRelays.length > 0) {
    showToast("לא נכללו בקישור, צריך להוסיף ידנית בצד השני: " + res.skippedRelays.join(", "));
  }
  await refreshState();
}));

byId("btnCopyOneShot").addEventListener("click", () => {
  const link = byId("generatedInviteText").textContent;
  const cmd = 'curl -fsSL https://raw.githubusercontent.com/bennizri/agentmesh/main/scripts/connect.sh | bash -s -- "' + link + '"';
  void copyText(cmd, "הפקודה הועתקה. שלח אותה לחבר, להדבקה בטרמינל");
});

byId("btnCopyInvite").addEventListener("click", () => {
  void copyText(byId("generatedInviteText").textContent, "הקישור הועתק. שלח אותו לחבר");
});

byId("btnDownloadQr").addEventListener("click", () => {
  if (!lastQrSvg) return;
  const blob = new Blob([lastQrSvg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "agentmesh-invite-qr.svg";
  a.click();
  URL.revokeObjectURL(url);
  showToast("קובץ ה-QR ירד למחשב");
});

byId("btnConfirmJoin").addEventListener("click", async () => {
  const link = byId("joinLinkInput").value.trim();
  if (!link || inFlight.has("join")) return;
  const errEl = byId("joinError");
  errEl.style.display = "none";
  inFlight.add("join");
  try {
    const res = await api("/api/pair", { method: "POST", body: JSON.stringify({ link }) });
    closeDialog(joinModal);
    await refreshState();
    openPeer(res.peerContact.npub);
    showToast("נשלחה בקשת חיבור אל " + res.peerContact.name);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = "block";
  } finally {
    inFlight.delete("join");
  }
});
`;
