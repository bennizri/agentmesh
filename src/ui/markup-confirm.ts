/** One in-app question dialog, used wherever a browser confirm() box would appear. */
export function renderConfirmDialogMarkup(): string {
  return `
<div class="modal-backdrop" id="confirmModal">
  <div class="modal modal-narrow" tabindex="-1" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmBody">
    <div class="stack">
      <h3 id="confirmTitle"></h3>
      <p id="confirmBody" class="confirm-body"></p>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn-primary" id="btnConfirmYes"></button>
      <button type="button" data-close-dialog>ביטול</button>
    </div>
  </div>
</div>`;
}
