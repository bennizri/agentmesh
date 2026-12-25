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
      <button type="button" class="control-pill" id="autopilotSwitch" role="switch" aria-checked="false" aria-label="מענה אוטומטי של ה-AI" title="כבוי: מודיע לך בלבד. דלוק: ה-AI שלך עונה לעמיתים אוטומטית, בלי להריץ פקודות.">
        <span class="switch" id="autopilotKnob"></span>
        <span id="autopilotLabel" class="wide-only">התראות בלבד</span>
        <span class="narrow-only">AI</span>
      </button>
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
