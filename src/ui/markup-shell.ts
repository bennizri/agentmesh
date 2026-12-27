import { icon } from "./icons.js";

/** Top bar: identity, the chat / board view switch, and node-wide controls. */
export function renderTopbarMarkup(): string {
  return `
  <header class="topbar">
    <div class="brand">
      <div class="logo">${icon("mesh", 28)}</div>
      <div class="node-meta">
        <span class="node-name"><bdi id="myName">AgentMesh</bdi></span>
        <button class="node-npub-btn" id="btnMyQr" title="הצג QR והעתק את ה-npub שלי">
          <span id="myNpubText">טוען...</span>
        </button>
      </div>
    </div>

    <nav class="view-switch" aria-label="תצוגה">
      <button type="button" id="btnViewChat" aria-current="page">${icon("chat")}צ׳אט</button>
      <button type="button" id="btnSwarmBoard" title="מי עובד על מה, בכל המחשבים">${icon("board")}לוח <bdi>Swarm</bdi>
        <span id="swarmCountPill" class="pill pill-unread" style="display:none;"></span>
      </button>
    </nav>

    <div class="top-actions">
      <div class="reply-mode" role="group" aria-label="מי שולח תשובות לעמיתים">
        <button type="button" id="btnReplyAsk" aria-pressed="true" title="ה-AI מציע תשובה, בצ׳אט הפתוח שלך או כאן, ושולח אותה רק אחרי שתאשר">
          <span class="wide-only">עונה אחרי אישור שלי</span><span class="narrow-only">באישור</span>
        </button>
        <button type="button" id="btnReplyAuto" aria-pressed="false" title="ה-AI עונה לעמיתים לבד, בלי לשאול אותך ובלי להריץ פקודות">
          <span class="wide-only">עונה בשמי</span><span class="narrow-only">בשמי</span>
        </button>
      </div>
      <button type="button" class="master-switch online" id="masterSwitch" role="switch" aria-checked="true" aria-label="חיבור הצומת" title="הפעלה או ניתוק של כל החיבורים">
        <span class="switch on" id="masterSwitchKnob"></span>
        <span id="masterLabel">מחובר</span>
      </button>
      <button type="button" class="btn-icon btn-ghost" id="btnTheme" title="החלף מצב בהיר / כהה"></button>
    </div>
  </header>

  <div class="offline-strip" id="offlineStrip" role="status">
    ${icon("offline")}
    <span id="offlineText"></span>
  </div>`;
}
