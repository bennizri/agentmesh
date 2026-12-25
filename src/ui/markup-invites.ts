import { icon } from "./icons.js";

function renderInviteFieldsMarkup(): string {
  return `
    <div class="field">
      <span class="field-label">רמת אמון לחיבור החדש</span>
      <div class="trust-grid">
        <button type="button" class="trust-option selected" aria-pressed="true" data-trust="COLLEAGUE">
          <span class="trust-option-title">עמית</span>
          <span class="trust-option-desc">שאלות עוברות. משימות מחכות בהסגר עד שתאשר</span>
        </button>
        <button type="button" class="trust-option" aria-pressed="false" data-trust="TRUSTED_SWARM">
          <span class="trust-option-title">מחשב שלי</span>
          <span class="trust-option-desc">משימות מתקבלות בלי אישור, למחשבים ולשרתים הפרטיים שלך</span>
        </button>
      </div>
    </div>
    <div class="field-row">
      <div class="field">
        <label for="invLabel">למי ההזמנה</label>
        <input id="invLabel" class="user-text" type="text" dir="auto" placeholder="דני, פרונטאנד" />
      </div>
      <div class="field">
        <label for="invTtl">תוקף</label>
        <select id="invTtl">
          <option value="15" selected>15 דקות</option>
          <option value="60">שעה</option>
          <option value="1440">24 שעות</option>
        </select>
      </div>
    </div>
    <label class="check-row">
      <span>הכנס להסגר את כל ההודעות ממנו, גם שאלות</span>
      <input id="invReqApproval" type="checkbox" />
      <span class="switch" id="invReqApprovalKnob"></span>
    </label>`;
}

function renderInviteModalMarkup(): string {
  return `
<div class="modal-backdrop" id="inviteModal">
  <div class="modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="inviteModalTitle">
    <div class="modal-head">
      <h3 id="inviteModalTitle">הזמנה חד-פעמית</h3>
      <button type="button" class="btn-ghost btn-icon" data-close-dialog aria-label="סגור">${icon("close")}</button>
    </div>${renderInviteFieldsMarkup()}
    <button type="button" class="btn-primary" id="btnGenerateInvite">צור קישור ו-QR</button>
    <div class="invite-result" id="generatedInviteWrap">
      <span>סרוק את ה-QR או שלח את הקישור</span>
      <div class="qr-frame" id="generatedQrFrame"></div>
      <div class="invite-code-text" id="generatedInviteText"></div>
      <div class="invite-result-actions">
        <button type="button" class="btn-primary" id="btnCopyOneShot" title="פקודה אחת להדבקה בטרמינל: מתקינה, מתחברת ופותחת את הצ׳אט">העתק פקודה לחבר</button>
        <button type="button" id="btnCopyInvite">העתק קישור</button>
        <button type="button" id="btnDownloadQr">הורד QR</button>
      </div>
    </div>
    <div id="activeInvitesSection" class="stack" style="display:none;">
      <div class="section-title">קישורים שממתינים לחיבור</div>
      <div class="active-invites-list" id="activeInvitesWrap"></div>
    </div>
    <div class="modal-footer"><button type="button" data-close-dialog>סגור</button></div>
  </div>
</div>`;
}

function renderIdentityModalMarkup(): string {
  return `
<div class="modal-backdrop" id="myQrModal">
  <div class="modal modal-narrow" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="myQrModalTitle">
    <div class="modal-head">
      <h3 id="myQrModalTitle">הזהות שלי</h3>
      <button type="button" class="btn-ghost btn-icon" data-close-dialog aria-label="סגור">${icon("close")}</button>
    </div>
    <div class="qr-block">
      <div class="qr-frame" id="myQrFrame"></div>
      <div class="invite-code-text" id="myQrNpubFull"></div>
    </div>
    <button type="button" class="btn-primary" id="btnCopyMyNpub">העתק npub</button>
  </div>
</div>`;
}

function renderScanPaneMarkup(): string {
  return `
    <div id="joinScanPane" class="stack" style="display:none;">
      <div class="camera-box" id="cameraBox">
        <video id="qrVideo" playsinline muted style="display:none;"></video>
        <div class="camera-reticle" id="cameraReticle" style="display:none;"></div>
        <div class="camera-placeholder" id="cameraPlaceholder">הפעל מצלמה כדי לסרוק QR, או העלה צילום מסך שלו</div>
      </div>
      <canvas id="qrCanvas" style="display:none;"></canvas>
      <div class="invite-result-actions">
        <button type="button" class="btn-primary" id="btnStartCamera">הפעל מצלמה</button>
        <button type="button" id="btnUploadQr">העלה תמונת QR</button>
        <input type="file" id="qrFileInput" accept="image/*" style="display:none;" />
      </div>
      <div id="scanStatus" class="scan-status"></div>
    </div>`;
}

function renderJoinModalMarkup(): string {
  return `
<div class="modal-backdrop" id="joinModal">
  <div class="modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="joinModalTitle">
    <div class="modal-head">
      <h3 id="joinModalTitle">התחברות מקישור או QR</h3>
      <button type="button" class="btn-ghost btn-icon" data-close-dialog aria-label="סגור">${icon("close")}</button>
    </div>
    <div class="scan-tabs">
      <button type="button" class="scan-tab active" id="tabPasteLink">הדבק קישור</button>
      <button type="button" class="scan-tab" id="tabScanQr">סרוק QR</button>
    </div>
    <div id="joinPastePane" class="field">
      <label for="joinLinkInput">הקישור שקיבלת</label>
      <input id="joinLinkInput" type="text" dir="ltr" placeholder="agentmesh://pair/..." />
    </div>${renderScanPaneMarkup()}
    <div id="joinError" class="error-text" style="display:none;"></div>
    <div class="modal-footer">
      <button type="button" class="btn-primary" id="btnConfirmJoin">התחבר</button>
      <button type="button" data-close-dialog>ביטול</button>
    </div>
  </div>
</div>`;
}

export function renderInviteDialogsMarkup(): string {
  return renderInviteModalMarkup() + renderIdentityModalMarkup() + renderJoinModalMarkup();
}
