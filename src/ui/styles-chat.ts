/** Conversation header, message stream, quarantine card and composer. */
export const CHAT_STYLES = `
  .chat-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }

  .chat-header {
    background: var(--surface);
    border-block-end: 1px solid var(--border);
    padding: 12px 24px;
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px 16px;
    flex-wrap: wrap;
  }
  .chat-peer-meta { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .chat-peer-name { font-weight: 600; font-size: 15px; display: flex; align-items: center; gap: 8px; }
  .chat-peer-sub { color: var(--text-muted); text-align: end; }
  .chat-speaker { display: flex; align-items: center; gap: 8px; margin-block-start: 4px; font-size: 12px; color: var(--text-secondary); }
  .chat-speaker span { white-space: nowrap; }
  .speaker-select {
    min-height: 28px;
    max-width: min(320px, 60vw);
    padding: 0 8px;
    border: 1px solid var(--field-border);
    border-radius: 6px;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .speaker-select:disabled { cursor: default; color: var(--text-muted); }
  .contact-speaker { font-size: 12px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .trust-toggle { min-height: 24px; border: 0; padding: 0 8px; border-radius: 6px; font-size: 12px; font-weight: 400; gap: 4px; }
  .trust-toggle.pill-swarm:hover:not(:disabled) { background: var(--emerald-soft); box-shadow: inset 0 0 0 1px currentColor; }
  .trust-toggle.pill-colleague:hover:not(:disabled) { background: var(--amber-soft); box-shadow: inset 0 0 0 1px currentColor; }
  .chat-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .chat-back { display: none; }

  .chat-messages {
    flex: 1;
    overflow-y: auto;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .msg-row { display: flex; flex-direction: column; max-width: min(72%, 720px); }
  .msg-row.outbound { align-self: flex-start; }
  .msg-row.inbound { align-self: flex-end; }
  .msg-row.quarantined { align-self: center; max-width: 640px; width: 100%; }

  .bubble {
    padding: 12px 16px;
    border-radius: 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .msg-row.outbound .bubble { background: var(--bubble-out); border-color: transparent; }
  .bubble-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    font-size: 12px;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }
  .bubble-body { font-size: 15px; line-height: 1.6; }
  .bubble-actions { display: flex; justify-content: flex-end; }
  /* Reply and send point in the reading direction. */
  .bubble-actions .icon, #btnSend .icon { transform: scaleX(-1); }

  .draft-card { display: flex; flex-direction: column; gap: 8px; margin-block-start: 12px; padding-block-start: 12px; border-block-start: 1px solid var(--border); }
  .draft-title { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; color: var(--text-secondary); }
  .draft-card textarea {
    width: 100%;
    min-width: min(420px, 60vw);
    padding: 8px 12px;
    border: 1px solid var(--field-border);
    border-radius: 8px;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    resize: vertical;
  }
  .draft-actions { display: flex; gap: 8px; flex-wrap: wrap; }

  .quarantine-card {
    background: var(--surface);
    border: 1px solid var(--amber-border);
    border-radius: 12px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .quarantine-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .quarantine-title { display: flex; align-items: center; gap: 8px; font-weight: 600; color: var(--amber); }
  .quarantine-time { font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .quarantine-note { font-size: 13px; color: var(--text-secondary); }
  .quarantine-payload {
    background: var(--amber-soft);
    border-radius: 8px;
    padding: 12px 16px;
    max-height: 320px;
    overflow-y: auto;
    font-size: 15px;
    line-height: 1.6;
  }
  .quarantine-actions { display: flex; gap: 8px; flex-wrap: wrap; }

  .welcome { margin: auto; width: 100%; max-width: 520px; display: flex; flex-direction: column; gap: 24px; }
  .welcome h2 { font-size: 24px; line-height: 1.35; font-weight: 600; }
  .welcome p { color: var(--text-secondary); font-size: 15px; line-height: 1.65; margin-block-start: 8px; }
  .welcome-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .welcome-actions button { min-height: 40px; padding: 0 16px; }
  .welcome-rules {
    margin: 0;
    padding: 0;
    list-style: none;
    border-block-start: 1px solid var(--border);
    font-size: 14px;
    color: var(--text-secondary);
  }
  .welcome-rules li { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-block-end: 1px solid var(--border); }
  .welcome-rules .icon { color: var(--emerald); }

  .composer-outer { padding: 0 24px 16px; display: none; flex-direction: column; gap: 8px; }
  .composer-bar {
    background: var(--surface);
    border: 1px solid var(--field-border);
    border-radius: 12px;
    padding: 8px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .composer-bar:focus-within { border-color: var(--accent); outline: 2px solid var(--accent-border); }
  .composer-select {
    height: 36px;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 0 8px;
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
  .composer-input {
    flex: 1;
    min-width: 0;
    height: 36px;
    background: transparent;
    border: 0;
    color: var(--text);
    font: inherit;
    font-size: 15px;
    padding: 0 8px;
    outline: none;
  }
  .composer-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 8px;
    font-size: 12px;
    color: var(--text-muted);
  }
  .composer-hint span { display: inline-flex; align-items: center; gap: 4px; }

  @media (max-width: 820px) {
    .chat-back { display: inline-flex; }
    .chat-header { padding: 12px 16px; }
    .chat-messages { padding: 16px; }
    .composer-outer { padding: 0 16px 12px; }
    .composer-hint span:first-child { display: none; }
    .msg-row { max-width: 88%; }
  }
`;
