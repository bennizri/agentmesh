import { icon } from "./icons.js";

function renderSidebarMarkup(): string {
  return `
    <aside class="sidebar">
      <div class="sidebar-top">
        <div class="sidebar-title-row">
          <h2 class="sidebar-title">שיחות<span id="contactCount">0</span></h2>
          <span id="pendingGlobalPill" class="pill pill-quarantine" style="display:none;"></span>
        </div>
        <div class="search-wrap">
          ${icon("search")}
          <input id="searchInput" class="search-input user-text" type="text" dir="auto" placeholder="חיפוש" aria-label="חיפוש איש קשר" />
        </div>
        <div class="sidebar-actions">
          <button type="button" class="btn-primary" id="btnNewInvite">${icon("qr")}הזמנה</button>
          <button type="button" id="btnJoinInvite">${icon("link")}התחברות</button>
        </div>
      </div>
      <div class="contact-list" id="contactList"></div>
      <div class="sidebar-footer">
        <button type="button" class="relay-indicator" id="relayIndicator" title="בריאות, תור AI ושרתי Nostr">
          <span class="pulse-dot" id="relayDot"></span>
          <span id="relaySummary"></span>
          <span id="failedJobsBadge" class="pill pill-blocked" style="display:none;"></span>
        </button>
        <button type="button" class="btn-link" id="btnHealthShortcut">בריאות ותור</button>
      </div>
    </aside>`;
}

function renderChatHeaderMarkup(): string {
  return `
      <div class="chat-header" id="chatHeader">
        <div class="chat-peer-meta">
          <button type="button" class="btn-icon btn-ghost chat-back" id="btnChatBack" title="חזרה לרשימה">${icon("back")}</button>
          <div class="avatar" id="chatAvatar"></div>
          <div>
            <div class="chat-peer-name">
              <bdi id="chatPeerName"></bdi>
              <span id="chatPeerTrust"></span>
            </div>
            <div class="chat-peer-sub mono ltr" id="chatPeerNpub"></div>
            <label class="chat-speaker" title="הצ'אט שמתעורר כשמגיעה הודעה מאיש הקשר הזה, ועונה לו">
              <span>הסוכן שמדבר</span>
              <select id="chatSpeaker" class="speaker-select"></select>
            </label>
          </div>
        </div>
        <div class="chat-controls">
          <button type="button" class="control-pill" id="pillPeerConn" role="switch" title="נתק או פתח מחדש את החיבור עם איש קשר זה">
            <span class="switch on" id="knobPeerConn"></span>
            <span id="labelPeerConn">מחובר</span>
          </button>
          <button type="button" class="control-pill" id="pillPeerApproval" role="switch" title="כשהמתג דלוק, הסוכן שלך לא רואה הודעות מאיש הקשר הזה עד שתאשר אותן. לא קשור לתשובות שלך.">
            <span class="switch" id="knobPeerApproval"></span>
            <span>אשר הודעות נכנסות</span>
          </button>
          <button type="button" class="btn-icon btn-danger-soft" id="btnRemovePeer" title="הסר איש קשר">${icon("trash")}</button>
        </div>
      </div>`;
}

function renderComposerMarkup(): string {
  return `
      <div class="composer-outer" id="composerOuter">
        <form class="composer-bar" id="composer">
          <select class="composer-select" id="msgType" title="סוג הודעה">
            <option value="QUESTION">QUESTION</option>
            <option value="ANSWER">ANSWER</option>
            <option value="STATUS">STATUS</option>
            <option value="TASK">TASK</option>
          </select>
          <input class="composer-input user-text" id="msgInput" type="text" dir="auto" placeholder="הודעה" autocomplete="off" />
          <button type="submit" class="btn-primary btn-icon" id="btnSend" title="שלח">${icon("send", 18)}</button>
        </form>
        <div class="composer-hint">
          <span>${icon("lock", 14)}מוצפן מקצה לקצה. הודעה עם סוד או מפתח נחסמת לפני השליחה</span>
          <span id="composerPeerStatus"></span>
        </div>
      </div>`;
}

/** Chat view: contacts sidebar and the selected conversation. */
export function renderChatViewMarkup(): string {
  return `
  <div class="main" id="chatView">${renderSidebarMarkup()}
    <section class="chat-pane">${renderChatHeaderMarkup()}
      <div class="chat-messages" id="chatMessages"></div>${renderComposerMarkup()}
    </section>
  </div>`;
}
