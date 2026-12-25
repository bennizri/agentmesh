/** Browser script, part 8: opening and closing dialogs, including keyboard focus. */
export const DIALOGS_SCRIPT = String.raw`
const inviteModal = byId("inviteModal");
const joinModal = byId("joinModal");
const relaysModal = byId("relaysModal");
const myQrModal = byId("myQrModal");
const confirmModal = byId("confirmModal");
let dialogOpener = null;
let answerConfirm = null;

// The page behind an open dialog is inert: it cannot be clicked, typed in or tabbed to.
function openDialog(dialog) {
  dialogOpener = document.activeElement;
  dialog.classList.add("open");
  document.querySelector(".app").inert = true;
  dialog.querySelector(".modal").focus();
}

function closeDialog(dialog) {
  if (!dialog.classList.contains("open")) return;
  if (dialog === joinModal) stopQrCamera();
  dialog.classList.remove("open");
  document.querySelector(".app").inert = false;
  if (dialogOpener?.isConnected) dialogOpener.focus();
  if (dialog === confirmModal) answerConfirm?.(false);
}

// Resolves to true only when the user presses the action button. Escape, Cancel and
// a click outside all mean no.
function askConfirm({ title, body, action, danger }) {
  return new Promise((resolve) => {
    answerConfirm = resolve;
    byId("confirmTitle").textContent = title;
    byId("confirmBody").textContent = body;
    byId("btnConfirmYes").textContent = action;
    byId("btnConfirmYes").className = danger ? "btn-danger" : "btn-primary";
    openDialog(confirmModal);
  });
}

byId("btnConfirmYes").addEventListener("click", () => {
  answerConfirm?.(true);
  answerConfirm = null;
  closeDialog(confirmModal);
});

function openInviteModal() {
  byId("generatedInviteWrap").style.display = "none";
  openDialog(inviteModal);
}

function openJoinModal() {
  byId("joinLinkInput").value = "";
  byId("joinError").style.display = "none";
  byId("scanStatus").textContent = "";
  openDialog(joinModal);
  setJoinTab("paste");
}

[inviteModal, joinModal, relaysModal, myQrModal, confirmModal].forEach((dialog) => {
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog || e.target.closest("[data-close-dialog]")) closeDialog(dialog);
  });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") document.querySelectorAll(".modal-backdrop.open").forEach(closeDialog);
});

byId("btnNewInvite").onclick = openInviteModal;
byId("btnAddMachine").onclick = openInviteModal;
byId("btnJoinInvite").onclick = openJoinModal;
byId("btnMyQr").onclick = () => openDialog(myQrModal);
byId("relayIndicator").onclick = () => openDialog(relaysModal);
byId("btnHealthShortcut").onclick = () => openDialog(relaysModal);
`;
