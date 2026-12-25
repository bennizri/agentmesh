import { icon } from "./icons.js";

function renderProviderFieldsMarkup(): string {
  return `
      <div class="field-pair">
        <div class="field">
          <label for="providerSelect">ספק</label>
          <select id="providerSelect">
            <option value="claude">Claude Code CLI</option>
            <option value="codex">OpenAI Codex CLI</option>
            <option value="gemini">Google Gemini CLI</option>
            <option value="openai">OpenAI / OpenRouter / Ollama</option>
            <option value="custom">Custom Command</option>
          </select>
        </div>
        <div class="field">
          <label for="providerModel">מודל, לא חובה</label>
          <input id="providerModel" type="text" dir="ltr" placeholder="gpt-4o-mini / haiku" />
        </div>
      </div>
      <div id="providerOpenAiFields" class="field-pair" style="display:none;">
        <div class="field">
          <label for="providerBaseUrl"><bdi>Base URL</bdi></label>
          <input id="providerBaseUrl" type="text" dir="ltr" placeholder="https://api.openai.com/v1" />
        </div>
        <div class="field">
          <label for="providerApiKeyEnv">משתנה סביבה עם המפתח</label>
          <input id="providerApiKeyEnv" type="text" dir="ltr" placeholder="OPENAI_API_KEY" />
        </div>
      </div>
      <div id="providerCustomField" class="field" style="display:none;">
        <label for="providerCustomCmd">נתיב לסקריפט או לסוכן</label>
        <input id="providerCustomCmd" type="text" dir="ltr" placeholder="/path/to/my-agent.sh" />
      </div>`;
}

/** Node health, autopilot queue, AI provider and relay list. */
export function renderHealthDialogMarkup(): string {
  return `
<div class="modal-backdrop" id="relaysModal">
  <div class="modal" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="relaysModalTitle">
    <div class="modal-head">
      <h3 id="relaysModalTitle">בריאות הצומת</h3>
      <button type="button" class="btn-ghost btn-icon" data-close-dialog aria-label="סגור">${icon("close")}</button>
    </div>
    <div class="health-grid" id="healthMetrics"></div>
    <div class="invite-item" id="healthQuotaRow"></div>
    <div id="healthFailuresSection" class="stack" style="display:none;">
      <div class="section-title">כשלי AI אחרונים</div>
      <div id="healthFailuresList" class="stack"></div>
    </div>
    <div class="section-title">ספק AI לתשובות אוטומטיות</div>
    <div class="stack">${renderProviderFieldsMarkup()}
      <div class="contact-row">
        <span id="providerStatusHint" class="quarantine-note"></span>
        <button type="button" class="btn-primary btn-small" id="btnSaveProvider">שמור ספק</button>
      </div>
    </div>
    <div class="section-title">שרתי <bdi>Nostr</bdi></div>
    <div id="relaysList" class="stack"></div>
  </div>
</div>`;
}
