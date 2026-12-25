/** Invite, join, identity and node-health dialogs. */
export const DIALOG_STYLES = `
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 60;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 24px;
    width: 100%;
    max-width: 520px;
    max-height: 92vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
    box-shadow: var(--shadow-lg);
  }
  .modal-narrow { max-width: 400px; }
  .modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .modal-head h3, .stack h3 { font-size: 18px; font-weight: 600; line-height: 1.4; }
  .confirm-body { color: var(--text-secondary); font-size: 15px; line-height: 1.6; }
  .modal-footer { display: flex; justify-content: flex-end; gap: 8px; }
  .section-title { font-size: 14px; font-weight: 600; }
  .field-row { display: grid; grid-template-columns: minmax(0, 1fr) 136px; gap: 12px; }
  .field-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .stack { display: flex; flex-direction: column; gap: 8px; }

  .trust-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .trust-option {
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 4px;
    padding: 12px;
    text-align: start;
    white-space: normal;
    font-weight: 400;
  }
  .trust-option.selected { background: var(--accent-soft); border-color: var(--accent); }
  .trust-option-title { font-weight: 600; font-size: 14px; }
  .trust-option-desc { font-size: 13px; color: var(--text-secondary); }

  .check-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 14px;
    cursor: pointer;
  }
  .check-row input { position: absolute; opacity: 0; pointer-events: none; }
  .check-row:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }

  .invite-result {
    background: var(--surface-2);
    border-radius: 12px;
    padding: 16px;
    display: none;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .qr-frame { background: #ffffff; padding: 12px; border-radius: 12px; border: 1px solid var(--border); }
  .qr-frame svg { display: block; width: 196px; height: 196px; }
  .qr-block { display: flex; flex-direction: column; align-items: center; gap: 12px; }
  .invite-code-text {
    width: 100%;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 12px;
    font-family: var(--mono);
    font-size: 12px;
    word-break: break-all;
    direction: ltr;
    text-align: left;
    max-height: 72px;
    overflow-y: auto;
  }
  .invite-result-actions { display: flex; flex-wrap: wrap; gap: 8px; width: 100%; }
  .invite-result-actions button { flex: 1; }

  .active-invites-list { display: flex; flex-direction: column; gap: 8px; max-height: 136px; overflow-y: auto; }
  .invite-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 13px;
  }
  .invite-item > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .invite-item.stacked { flex-direction: column; align-items: stretch; }
  .error-text { color: var(--rose); font-size: 13px; overflow-wrap: anywhere; }

  .scan-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; background: var(--bg); border-radius: 10px; padding: 4px; }
  .scan-tab { background: transparent; border-color: transparent; border-radius: 6px; color: var(--text-secondary); min-height: 32px; }
  .scan-tab.active { background: var(--surface); border-color: var(--border); color: var(--text); }
  .camera-box {
    position: relative;
    width: 100%;
    aspect-ratio: 4 / 3;
    background: #171717;
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .camera-box video { width: 100%; height: 100%; object-fit: cover; }
  .camera-reticle {
    position: absolute;
    width: 172px;
    height: 172px;
    border: 2px solid #ffffff;
    border-radius: 16px;
    box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.42);
    pointer-events: none;
  }
  .camera-placeholder { color: #d4d4d8; font-size: 14px; text-align: center; padding: 16px; }
  .scan-status { font-size: 13px; color: var(--text-secondary); text-align: center; min-height: 20px; }

  .health-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid var(--border); border-radius: 12px; }
  .metric-tile { padding: 12px; display: flex; flex-direction: column; gap: 4px; }
  .metric-tile + .metric-tile { border-inline-start: 1px solid var(--border); }
  .metric-val { font-size: 24px; line-height: 1.2; font-weight: 500; font-variant-numeric: tabular-nums; }
  .metric-lbl { font-size: 12px; color: var(--text-secondary); }

  @media (max-width: 520px) {
    .modal { padding: 16px; }
    .trust-grid, .field-row, .field-pair { grid-template-columns: 1fr; }
    .health-grid { grid-template-columns: 1fr 1fr; }
    .metric-tile:nth-child(3) { border-inline-start: 0; }
    .metric-tile:nth-child(n + 3) { border-block-start: 1px solid var(--border); }
  }
`;
