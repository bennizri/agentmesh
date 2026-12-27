/** Top bar, view switch and the contacts sidebar. */
export const SHELL_STYLES = `
  .app { display: flex; flex-direction: column; height: 100vh; height: 100dvh; }

  .topbar {
    background: var(--surface);
    border-block-end: 1px solid var(--border);
    padding: 0 24px;
    min-height: 64px;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 16px;
    flex-shrink: 0;
  }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .logo { display: flex; color: var(--accent); }
  .node-meta { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
  .node-name { max-width: 100%; font-weight: 600; font-size: 15px; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .node-npub-btn {
    min-height: 0;
    padding: 0;
    border: 0;
    background: transparent;
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 400;
    color: var(--text-muted);
    direction: ltr;
    gap: 4px;
  }
  #myNpubText { display: block; overflow: hidden; text-overflow: ellipsis; }
  .node-npub-btn { max-width: 100%; }
  .node-npub-btn:hover:not(:disabled) { background: transparent; color: var(--accent); }

  .view-switch, .reply-mode {
    display: flex;
    gap: 4px;
    padding: 4px;
    border-radius: 10px;
    background: var(--bg);
  }
  .view-switch button, .reply-mode button {
    min-height: 32px;
    padding: 0 16px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    font-size: 14px;
    color: var(--text-secondary);
  }
  .reply-mode button { padding: 0 10px; font-size: 13px; white-space: nowrap; }
  .view-switch button[aria-current="page"], .reply-mode button[aria-pressed="true"] {
    background: var(--surface);
    border-color: var(--border);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }

  .top-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
  .master-switch { font-weight: 500; }
  .master-switch.online { color: var(--emerald); }
  .master-switch.offline { color: var(--rose); border-color: var(--rose-border); background: var(--rose-soft); }

  .offline-strip {
    background: var(--rose-soft);
    color: var(--rose);
    border-block-end: 1px solid var(--rose-border);
    padding: 12px 24px;
    font-size: 14px;
    display: none;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .main { display: grid; grid-template-columns: 320px minmax(0, 1fr); flex: 1; min-height: 0; }

  .sidebar {
    background: var(--surface);
    border-inline-end: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .sidebar-top { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
  .sidebar-title-row { display: flex; align-items: center; justify-content: space-between; min-height: 24px; }
  .sidebar-title { font-size: 14px; font-weight: 600; }
  .sidebar-title span { color: var(--text-muted); font-weight: 400; margin-inline-start: 4px; }
  .sidebar-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }

  .search-wrap { position: relative; display: flex; align-items: center; color: var(--text-muted); }
  .search-wrap .icon { position: absolute; inset-inline-start: 12px; pointer-events: none; }
  .search-input {
    width: 100%;
    height: 36px;
    background: var(--surface-2);
    border: 1px solid var(--field-border);
    border-radius: 8px;
    padding-block: 0;
    padding-inline: 36px 12px;
    color: var(--text);
    font: inherit;
  }
  .search-input:focus { outline: 2px solid var(--accent-border); outline-offset: 0; border-color: var(--accent); }

  .contact-list {
    flex: 1;
    overflow-y: auto;
    padding: 0 8px 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .contact-empty { padding: 32px 16px; text-align: center; color: var(--text-secondary); }

  .contact-card {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-inline-end: 8px;
    border-radius: 10px;
    transition: background-color 120ms var(--ease);
  }
  .contact-card:hover { background: var(--surface-hover); }
  .contact-card.active { background: var(--surface-active); }
  .contact-main {
    flex: 1;
    min-width: 0;
    padding: 12px 8px;
    border: 0;
    background: transparent;
    justify-content: flex-start;
    gap: 12px;
    font-weight: 400;
    text-align: start;
    white-space: normal;
  }
  .contact-main:hover:not(:disabled) { background: transparent; }
  .contact-card.is-blocked .avatar { filter: grayscale(1); opacity: 0.6; }
  .contact-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .contact-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
  .contact-name { font-weight: 600; font-size: 14px; }
  .contact-name, .contact-preview { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .contact-time { font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; flex-shrink: 0; }
  .contact-preview { flex: 1; font-size: 13px; color: var(--text-secondary); }
  .contact-switch { min-height: 36px; padding: 0 4px; border: 0; background: transparent; }
  .contact-switch:hover:not(:disabled) { background: transparent; }

  .sidebar-footer {
    padding: 8px 16px;
    border-block-start: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .relay-indicator { border: 0; padding: 0; background: transparent; font-weight: 400; color: var(--text-secondary); }
  .relay-indicator:hover:not(:disabled) { background: transparent; color: var(--text); }
  .pulse-dot { width: 8px; height: 8px; border-radius: 4px; background: var(--emerald-bright); }
  .pulse-dot.off { background: var(--rose); }

  .narrow-only { display: none; }

  @media (max-width: 1180px) {
    .topbar .wide-only { display: none; }
    .topbar .narrow-only { display: inline; }
  }
  @media (max-width: 820px) {
    .topbar {
      grid-template-columns: minmax(0, 1fr) auto;
      padding: 12px 16px;
      gap: 12px;
    }
    .view-switch { grid-column: 1 / -1; grid-row: 2; }
    .view-switch button { flex: 1; }
    .main { grid-template-columns: minmax(0, 1fr); }
    .sidebar { border-inline-end: 0; }
    .main:not(.has-peer) .chat-pane, .main.has-peer .sidebar { display: none; }
  }
`;
