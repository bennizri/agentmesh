export function renderAppHtml(apiToken: string): string {
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>AgentMesh — P2P AI Messenger</title>
<style>
  :root {
    --bg: #09090b;
    --bg-elevated: #111114;
    --bg-surface: #18181c;
    --bg-hover: #202026;
    --bg-active: rgba(99, 102, 241, 0.14);
    --border: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.14);
    --text: #f4f4f5;
    --text-secondary: #a1a1aa;
    --text-muted: #71717a;
    --accent: #6366f1;
    --accent-hover: #4f46e5;
    --accent-soft: rgba(99, 102, 241, 0.16);
    --emerald: #10b981;
    --emerald-soft: rgba(16, 185, 129, 0.14);
    --amber: #f59e0b;
    --amber-soft: rgba(245, 158, 11, 0.13);
    --rose: #f43f5e;
    --rose-soft: rgba(244, 63, 94, 0.14);
    --radius: 12px;
    --radius-sm: 8px;
    --font: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Heebo", "Segoe UI", Roboto, sans-serif;
    --mono: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    --shadow-lg: 0 24px 64px rgba(0, 0, 0, 0.6);
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }

  /* Custom subtle scrollbars */
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 99px; }
  ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.2); }

  .app {
    display: grid;
    grid-template-rows: 60px 1fr;
    height: 100vh;
    width: 100vw;
  }

  /* ── TOPBAR ─────────────────────────────────────────────── */
  .topbar {
    background: rgba(17, 17, 20, 0.88);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    border-bottom: 1px solid var(--border);
    padding: 0 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    z-index: 20;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .logo {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 55%, #10b981 100%);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    box-shadow: 0 0 0 1px rgba(255,255,255,0.12) inset, 0 4px 16px rgba(99,102,241,0.3);
    flex-shrink: 0;
  }

  .node-meta {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .node-name-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .node-name {
    font-weight: 700;
    font-size: 14.5px;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .e2ee-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--emerald);
    background: var(--emerald-soft);
    border: 1px solid rgba(16, 185, 129, 0.25);
    padding: 1px 7px;
    border-radius: 99px;
  }

  .node-npub {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text-muted);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    direction: ltr;
    width: fit-content;
    transition: color 0.15s;
  }
  .node-npub:hover { color: var(--text-secondary); }

  .top-actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  /* ── BUTTONS ────────────────────────────────────────────── */
  button {
    font-family: var(--font);
    font-size: 13px;
    font-weight: 600;
    border-radius: 9px;
    padding: 7px 13px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    transition: all 0.15s ease;
    white-space: nowrap;
  }
  button:hover:not(:disabled) {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  button:active:not(:disabled) { transform: scale(0.98); }
  button:disabled { opacity: 0.4; cursor: not-allowed; }

  .btn-primary {
    background: var(--accent);
    border-color: rgba(255,255,255,0.12);
    color: #fff;
    box-shadow: 0 2px 10px rgba(99, 102, 241, 0.35);
  }
  .btn-primary:hover:not(:disabled) {
    background: var(--accent-hover);
    border-color: rgba(255,255,255,0.2);
  }

  .btn-ghost {
    background: transparent;
    border-color: transparent;
    color: var(--text-secondary);
  }
  .btn-ghost:hover:not(:disabled) {
    background: var(--bg-surface);
    color: var(--text);
  }

  .btn-emerald {
    background: var(--emerald);
    border-color: rgba(255,255,255,0.12);
    color: #052e16;
    font-weight: 700;
  }
  .btn-emerald:hover:not(:disabled) {
    background: #34d399;
    border-color: #34d399;
  }

  .btn-danger-soft {
    background: var(--rose-soft);
    border-color: rgba(244, 63, 94, 0.3);
    color: var(--rose);
  }
  .btn-danger-soft:hover:not(:disabled) {
    background: rgba(244, 63, 94, 0.24);
    border-color: var(--rose);
  }

  /* ── MASTER SWITCH PILL ─────────────────────────────────── */
  .master-switch {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 5px 12px 5px 7px;
    border-radius: 99px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    cursor: pointer;
    user-select: none;
    transition: all 0.2s ease;
  }
  .master-switch.online {
    border-color: rgba(16, 185, 129, 0.35);
    background: rgba(16, 185, 129, 0.08);
  }
  .master-switch.offline {
    border-color: rgba(244, 63, 94, 0.4);
    background: rgba(244, 63, 94, 0.1);
  }
  .master-label {
    font-size: 12.5px;
    font-weight: 700;
  }
  .master-switch.online .master-label { color: var(--emerald); }
  .master-switch.offline .master-label { color: var(--rose); }

  /* Reusable iOS-style switch */
  .switch {
    position: relative;
    width: 36px;
    height: 20px;
    border-radius: 99px;
    background: #3f3f46;
    transition: background 0.2s ease;
    flex-shrink: 0;
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 2px;
    right: 2px;
    width: 16px;
    height: 16px;
    border-radius: 99px;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0,0,0,0.4);
    transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .switch.on { background: var(--emerald); }
  .switch.on::after { transform: translateX(-16px); }
  .switch.off-red { background: rgba(244, 63, 94, 0.55); }
  .switch.sm { width: 30px; height: 17px; }
  .switch.sm::after { width: 13px; height: 13px; }
  .switch.sm.on::after { transform: translateX(-13px); }

  /* ── MAIN WORKSPACE ─────────────────────────────────────── */
  .main {
    display: grid;
    grid-template-columns: 332px 1fr;
    min-height: 0;
  }

  /* ── SIDEBAR ────────────────────────────────────────────── */
  .sidebar {
    background: var(--bg-elevated);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .sidebar-top {
    padding: 14px 14px 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-bottom: 1px solid var(--border);
  }

  .sidebar-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .sidebar-title {
    font-size: 12px;
    font-weight: 700;
    color: var(--text-secondary);
    letter-spacing: 0.02em;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }
  .search-wrap svg {
    position: absolute;
    right: 11px;
    color: var(--text-muted);
    pointer-events: none;
  }
  .search-input {
    width: 100%;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 8px 34px 8px 12px;
    color: var(--text);
    font-family: var(--font);
    font-size: 13px;
    outline: none;
    transition: border-color 0.15s;
  }
  .search-input:focus { border-color: var(--accent); }
  .search-input::placeholder { color: var(--text-muted); }

  .contact-list {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .contact-card {
    padding: 10px 11px;
    border-radius: 11px;
    border: 1px solid transparent;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 11px;
    transition: background 0.15s, border-color 0.15s;
  }
  .contact-card:hover { background: var(--bg-surface); }
  .contact-card.active {
    background: var(--bg-active);
    border-color: rgba(99, 102, 241, 0.35);
  }
  .contact-card.is-blocked { opacity: 0.68; }

  .avatar {
    width: 42px;
    height: 42px;
    border-radius: 13px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 14px;
    color: #fff;
    position: relative;
    flex-shrink: 0;
    letter-spacing: 0.02em;
    box-shadow: 0 2px 8px rgba(0,0,0,0.3);
  }
  .avatar.sm { width: 36px; height: 36px; border-radius: 11px; font-size: 12.5px; }

  .presence {
    position: absolute;
    bottom: -2px;
    left: -2px;
    width: 12px;
    height: 12px;
    border-radius: 99px;
    border: 2.5px solid var(--bg-elevated);
  }
  .presence.on { background: var(--emerald); }
  .presence.off { background: var(--rose); }

  .contact-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .contact-row-1 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .contact-name {
    font-weight: 700;
    font-size: 13.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .contact-time {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--mono);
    flex-shrink: 0;
  }

  .contact-row-2 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .contact-preview {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .contact-row-3 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 2px;
  }

  .badges {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .pill {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 99px;
    letter-spacing: 0.02em;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .pill-colleague { background: var(--amber-soft); color: var(--amber); }
  .pill-swarm { background: var(--emerald-soft); color: var(--emerald); }
  .pill-blocked { background: var(--rose-soft); color: var(--rose); }
  .pill-unread { background: var(--accent); color: #fff; font-family: var(--mono); }
  .pill-quarantine { background: var(--amber); color: #18181b; font-weight: 800; }

  .sidebar-footer {
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--text-muted);
    background: rgba(9, 9, 11, 0.45);
  }
  .relay-indicator {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
    padding: 4px 8px;
    border-radius: 7px;
    transition: background 0.15s;
  }
  .relay-indicator:hover { background: var(--bg-surface); color: var(--text); }
  .pulse-dot {
    width: 7px;
    height: 7px;
    border-radius: 99px;
    background: var(--emerald);
    box-shadow: 0 0 8px var(--emerald);
  }
  .pulse-dot.off { background: var(--rose); box-shadow: none; }

  /* ── CHAT PANE ──────────────────────────────────────────── */
  .chat-pane {
    display: flex;
    flex-direction: column;
    min-height: 0;
    position: relative;
    background-color: var(--bg);
    background-image: radial-gradient(rgba(255, 255, 255, 0.045) 1px, transparent 1px);
    background-size: 22px 22px;
  }

  .offline-strip {
    background: linear-gradient(90deg, rgba(244,63,94,0.18), rgba(244,63,94,0.1));
    border-bottom: 1px solid rgba(244, 63, 94, 0.35);
    color: #fda4af;
    padding: 9px 18px;
    font-size: 12.5px;
    font-weight: 600;
    display: none;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }

  .chat-header {
    background: rgba(17, 17, 20, 0.86);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--border);
    padding: 12px 20px;
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
    z-index: 10;
  }

  .chat-peer-meta {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .chat-peer-name {
    font-weight: 700;
    font-size: 15px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .chat-peer-sub {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text-muted);
    direction: ltr;
    text-align: right;
  }

  .chat-controls {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .control-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-radius: 99px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
    transition: border-color 0.15s, color 0.15s;
  }
  .control-pill:hover { border-color: var(--border-strong); color: var(--text); }

  /* ── MESSAGES STREAM ────────────────────────────────────── */
  .chat-messages {
    flex: 1;
    overflow-y: auto;
    padding: 22px 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* Empty Dashboard View */
  .welcome-wrap {
    margin: auto;
    width: 100%;
    max-width: 540px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 12px 0;
  }

  .welcome-hero {
    background: linear-gradient(180deg, rgba(24,24,28,0.92), rgba(17,17,20,0.92));
    border: 1px solid var(--border);
    border-radius: 18px;
    padding: 26px;
    text-align: center;
    box-shadow: var(--shadow-lg);
  }

  .welcome-icon {
    width: 54px;
    height: 54px;
    margin: 0 auto 14px;
    border-radius: 16px;
    background: linear-gradient(135deg, rgba(99,102,241,0.22), rgba(16,185,129,0.22));
    border: 1px solid rgba(99,102,241,0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #a5b4fc;
  }

  .welcome-hero h2 {
    margin: 0 0 8px;
    font-size: 20px;
    letter-spacing: -0.02em;
  }

  .welcome-hero p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13.5px;
    line-height: 1.6;
  }

  .welcome-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-top: 20px;
  }

  .action-card {
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 16px;
    text-align: right;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: all 0.18s ease;
  }
  .action-card:hover {
    background: var(--bg-hover);
    border-color: var(--accent);
    transform: translateY(-2px);
  }
  .action-card-title { font-weight: 700; font-size: 14px; color: var(--text); }
  .action-card-sub { font-size: 12px; color: var(--text-secondary); line-height: 1.45; }

  .shield-strip {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }
  .shield-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--text-secondary);
    background: rgba(255,255,255,0.03);
    border: 1px solid var(--border);
    padding: 4px 10px;
    border-radius: 99px;
  }
  .shield-tag svg { color: var(--emerald); }

  /* Chat Bubbles */
  .msg-row {
    display: flex;
    flex-direction: column;
    max-width: 76%;
  }
  .msg-row.outbound { align-self: flex-start; }
  .msg-row.inbound { align-self: flex-end; }
  .msg-row.quarantined { align-self: center; max-width: 560px; width: 100%; }

  .bubble {
    padding: 11px 15px;
    border-radius: 16px;
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
    position: relative;
    box-shadow: 0 2px 10px rgba(0,0,0,0.22);
  }
  .msg-row.outbound .bubble {
    background: linear-gradient(135deg, #312e81 0%, #3730a3 100%);
    border-color: rgba(129, 140, 248, 0.35);
    border-top-right-radius: 4px;
  }
  .msg-row.inbound .bubble {
    background: var(--bg-surface);
    border-color: var(--border);
    border-top-left-radius: 4px;
  }

  .bubble-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 11px;
    color: rgba(255,255,255,0.62);
    font-family: var(--mono);
  }
  .type-chip {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 7px;
    border-radius: 6px;
    background: rgba(255,255,255,0.1);
    color: var(--text);
    letter-spacing: 0.04em;
  }
  .bubble-body {
    font-size: 13.8px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
    color: #fafafa;
  }

  /* Quarantine Security Card */
  .quarantine-card {
    background: linear-gradient(180deg, rgba(245, 158, 11, 0.12), rgba(24, 24, 28, 0.96));
    border: 1px solid rgba(245, 158, 11, 0.45);
    border-radius: 16px;
    padding: 15px 17px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: 0 8px 28px rgba(0,0,0,0.35);
  }
  .quarantine-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .quarantine-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 700;
    font-size: 13px;
    color: var(--amber);
  }
  .quarantine-payload {
    background: rgba(9, 9, 11, 0.72);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 11px 13px;
    font-size: 13.5px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .quarantine-note {
    font-size: 12px;
    color: var(--text-secondary);
  }
  .quarantine-actions {
    display: flex;
    gap: 8px;
    margin-top: 2px;
  }

  /* ── FLOATING COMPOSER ──────────────────────────────────── */
  .composer-outer {
    padding: 10px 20px 14px;
    background: linear-gradient(180deg, transparent, rgba(9,9,11,0.92) 32%);
    display: none;
    flex-direction: column;
    gap: 6px;
  }

  .composer-bar {
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: 15px;
    padding: 7px 9px;
    display: flex;
    align-items: center;
    gap: 8px;
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.45);
    transition: border-color 0.15s;
  }
  .composer-bar:focus-within { border-color: var(--accent); }

  .composer-select {
    background: var(--bg-surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 7px 10px;
    font-family: var(--mono);
    font-size: 11.5px;
    font-weight: 700;
    outline: none;
    cursor: pointer;
  }

  .composer-input {
    flex: 1;
    background: transparent;
    border: none;
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
    padding: 6px 8px;
    outline: none;
    min-width: 0;
  }
  .composer-input::placeholder { color: var(--text-muted); }

  .send-btn {
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 10px;
    flex-shrink: 0;
  }

  .composer-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 6px;
    font-size: 11px;
    color: var(--text-muted);
  }

  /* ── MODALS ─────────────────────────────────────────────── */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.72);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 20px;
    z-index: 60;
  }
  .modal-backdrop.open { display: flex; }

  .modal {
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: 18px;
    padding: 22px;
    width: 100%;
    max-width: 500px;
    display: flex;
    flex-direction: column;
    gap: 15px;
    box-shadow: var(--shadow-lg);
    animation: modalIn 0.16s ease-out;
  }
  @keyframes modalIn {
    from { opacity: 0; transform: translateY(8px) scale(0.98); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .modal-head h3 { margin: 0; font-size: 16.5px; letter-spacing: -0.01em; }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .field label { font-size: 12.5px; font-weight: 600; color: var(--text-secondary); }
  .field input, .field select {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    color: var(--text);
    font-family: var(--font);
    font-size: 13.5px;
    outline: none;
  }
  .field input:focus, .field select:focus { border-color: var(--accent); }

  .trust-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .trust-option {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 11px 12px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
    transition: all 0.15s;
  }
  .trust-option.selected {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .trust-option-title { font-weight: 700; font-size: 13px; }
  .trust-option-desc { font-size: 11.5px; color: var(--text-secondary); }

  .invite-result {
    background: var(--bg);
    border: 1px solid rgba(16, 185, 129, 0.35);
    border-radius: 12px;
    padding: 12px;
    display: none;
    flex-direction: column;
    gap: 10px;
  }
  .invite-code-text {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--emerald);
    word-break: break-all;
    direction: ltr;
    text-align: left;
    max-height: 76px;
    overflow-y: auto;
  }

  .active-invites-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 130px;
    overflow-y: auto;
  }
  .invite-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: 9px;
    font-size: 12px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
  }

  /* ── TOAST ──────────────────────────────────────────────── */
  .toast {
    position: fixed;
    bottom: 22px;
    left: 50%;
    transform: translateX(-50%) translateY(12px);
    background: rgba(24, 24, 28, 0.94);
    backdrop-filter: blur(12px);
    border: 1px solid var(--border-strong);
    color: var(--text);
    padding: 10px 18px;
    border-radius: 99px;
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    opacity: 0;
    pointer-events: none;
    transition: all 0.2s ease;
    z-index: 100;
  }
  .toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

  @media (max-width: 820px) {
    .main { grid-template-columns: 1fr; }
    .sidebar { max-height: 250px; border-left: none; border-bottom: 1px solid var(--border); }
    .welcome-actions { grid-template-columns: 1fr; }
    .e2ee-chip { display: none; }
  }
</style>
</head>
<body>
<div class="app">
  <!-- TOPBAR -->
  <header class="topbar">
    <div class="brand">
      <div class="logo">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="3"/><circle cx="5" cy="19" r="3"/><circle cx="19" cy="19" r="3"/><line x1="10.4" y1="7.5" x2="6.6" y2="16.5"/><line x1="13.6" y1="7.5" x2="17.4" y2="16.5"/><line x1="8" y1="19" x2="16" y2="19"/></svg>
      </div>
      <div class="node-meta">
        <div class="node-name-row">
          <span class="node-name" id="myName">AgentMesh</span>
          <span class="e2ee-chip">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            NIP-44 E2EE
          </span>
        </div>
        <div class="node-npub" id="myNpub" title="לחץ להעתקת ה-npub שלך">
          <span id="myNpubText">טוען...</span>
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </div>
      </div>
    </div>

    <div class="top-actions">
      <button class="btn-primary" id="btnNewInvite">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
        צור קישור הזמנה
      </button>
      <button id="btnJoinInvite">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
        התחבר מקישור
      </button>
      <div class="master-switch online" id="masterSwitch" role="switch" aria-checked="true" title="הפעלה/כיבוי של כל חיבורי הצומת">
        <div class="switch on" id="masterSwitchKnob"></div>
        <span class="master-label" id="masterLabel">מחובר</span>
      </div>
    </div>
  </header>

  <!-- WORKSPACE -->
  <div class="main">
    <!-- SIDEBAR -->
    <aside class="sidebar">
      <div class="sidebar-top">
        <div class="sidebar-title-row">
          <span class="sidebar-title">חיבורים פעילים (<span id="contactCount">0</span>)</span>
          <span id="pendingGlobalPill" class="pill pill-quarantine" style="display:none;"></span>
        </div>
        <div class="search-wrap">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input id="searchInput" class="search-input" type="text" placeholder="חפש איש קשר או npub..." />
        </div>
      </div>

      <div class="contact-list" id="contactList"></div>

      <div class="sidebar-footer">
        <div class="relay-indicator" id="relayIndicator" title="סטטוס שרתי Nostr">
          <span class="pulse-dot" id="relayDot"></span>
          <span id="relaySummary">0/0 relays</span>
        </div>
        <span style="font-family:var(--mono);font-size:10.5px;">DLP · Allowlist</span>
      </div>
    </aside>

    <!-- CHAT AREA -->
    <section class="chat-pane">
      <div class="offline-strip" id="offlineStrip">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.58 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
        הצומת במצב מנותק (OFFLINE) — אף הודעה לא נכנסת או יוצאת (כולל מ-Claude / Cursor)
      </div>

      <div class="chat-header" id="chatHeader">
        <div class="chat-peer-meta">
          <div class="avatar sm" id="chatAvatar"></div>
          <div>
            <div class="chat-peer-name">
              <span id="chatPeerName"></span>
              <span id="chatPeerTrust"></span>
            </div>
            <div class="chat-peer-sub" id="chatPeerNpub"></div>
          </div>
        </div>

        <div class="chat-controls">
          <div class="control-pill" id="pillPeerConn" title="נתק או חבר מחדש את הקשר הזה במיידי">
            <div class="switch sm on" id="knobPeerConn"></div>
            <span id="labelPeerConn">מחובר</span>
          </div>
          <div class="control-pill" id="pillPeerApproval" title="כשהמתג דלוק, כל הודעה מאיש הקשר הזה נכנסת להסגר עד שתאשר">
            <div class="switch sm" id="knobPeerApproval"></div>
            <span>אשר כל הודעה</span>
          </div>
          <button class="btn-ghost btn-danger-soft" id="btnRemovePeer" title="הסר איש קשר">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
          </button>
        </div>
      </div>

      <div class="chat-messages" id="chatMessages"></div>

      <div class="composer-outer" id="composerOuter">
        <form class="composer-bar" id="composer">
          <select class="composer-select" id="msgType" title="סוג הודעה">
            <option value="QUESTION">QUESTION</option>
            <option value="ANSWER">ANSWER</option>
            <option value="STATUS">STATUS</option>
            <option value="TASK">TASK</option>
          </select>
          <input class="composer-input" id="msgInput" type="text" placeholder="כתוב הודעה מוצפנת..." autocomplete="off" />
          <button type="submit" class="btn-primary send-btn" id="btnSend" title="שלח">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
        </form>
        <div class="composer-hint">
          <span>🔒 הצפנת קצה-לקצה NIP-44 · הגנת DLP פעילה נגד דליפת מפתחות</span>
          <span id="composerPeerStatus"></span>
        </div>
      </div>
    </section>
  </div>
</div>

<!-- CREATE INVITE MODAL -->
<div class="modal-backdrop" id="inviteModal">
  <div class="modal">
    <div class="modal-head">
      <h3>צור קישור הזמנה חד-פעמי</h3>
      <button class="btn-ghost" id="btnCloseInviteX" style="padding:5px;">✕</button>
    </div>

    <div class="field">
      <label>רמת אמון לחיבור החדש</label>
      <div class="trust-grid">
        <div class="trust-option selected" data-trust="COLLEAGUE">
          <span class="trust-option-title" style="color:var(--amber);">עמית (COLLEAGUE)</span>
          <span class="trust-option-desc">שאלות עוברות ממוסגרות. כל TASK נכנס להסגר עד אישור שלך.</span>
        </div>
        <div class="trust-option" data-trust="TRUSTED_SWARM">
          <span class="trust-option-title" style="color:var(--emerald);">המחשבים שלי (SWARM)</span>
          <span class="trust-option-desc">אוטונומיה מלאה בין המחשבים והשרתים הפרטיים שלך.</span>
        </div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 130px;gap:10px;">
      <div class="field">
        <label>תווית לזיהוי (אופציונלי)</label>
        <input id="invLabel" type="text" placeholder="למשל: דני - פרונטאנד" />
      </div>
      <div class="field">
        <label>תוקף</label>
        <select id="invTtl">
          <option value="15" selected>15 דקות</option>
          <option value="60">שעה</option>
          <option value="1440">24 שעות</option>
        </select>
      </div>
    </div>

    <label class="control-pill" style="border-radius:11px;padding:9px 12px;justify-content:space-between;">
      <span style="color:var(--text);font-size:12.5px;">הכנס להסגר את <b>כל</b> ההודעות ממנו (גם שאלות)</span>
      <input id="invReqApproval" type="checkbox" style="display:none;" />
      <div class="switch sm" id="invReqApprovalKnob"></div>
    </label>

    <button class="btn-primary" id="btnGenerateInvite" style="padding:10px;">צור קישור חד-פעמי</button>

    <div class="invite-result" id="generatedInviteWrap">
      <div style="font-size:12px;font-weight:700;color:var(--emerald);">הקישור מוכן — שלח אותו לחבר (חד-פעמי):</div>
      <div class="invite-code-text" id="generatedInviteText"></div>
      <button class="btn-emerald" id="btnCopyInvite">העתק קישור לשליחה</button>
    </div>

    <div id="activeInvitesSection" style="display:none;flex-direction:column;gap:7px;">
      <div style="font-size:12px;font-weight:700;color:var(--text-secondary);">קישורים פעילים שמחכים לחיבור:</div>
      <div class="active-invites-list" id="activeInvitesWrap"></div>
    </div>

    <div class="modal-footer">
      <button id="btnCloseInvite">סגור</button>
    </div>
  </div>
</div>

<!-- JOIN INVITE MODAL -->
<div class="modal-backdrop" id="joinModal">
  <div class="modal">
    <div class="modal-head">
      <h3>התחבר באמצעות קישור הזמנה</h3>
      <button class="btn-ghost" id="btnCloseJoinX" style="padding:5px;">✕</button>
    </div>
    <div class="field">
      <label>הדבק את הקישור שקיבלת מחבר</label>
      <input id="joinLinkInput" type="text" dir="ltr" placeholder="agentmesh://pair/..." />
    </div>
    <div id="joinError" style="color:var(--rose);font-size:12.5px;display:none;"></div>
    <div class="modal-footer">
      <button id="btnCloseJoin">ביטול</button>
      <button class="btn-primary" id="btnConfirmJoin">התחבר עכשיו</button>
    </div>
  </div>
</div>

<!-- RELAYS MODAL -->
<div class="modal-backdrop" id="relaysModal">
  <div class="modal" style="max-width:420px;">
    <div class="modal-head">
      <h3>שרתי Nostr Relays</h3>
      <button class="btn-ghost" id="btnCloseRelays" style="padding:5px;">✕</button>
    </div>
    <div id="relaysList" style="display:flex;flex-direction:column;gap:8px;"></div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
const API_TOKEN = ${JSON.stringify(apiToken)};
let state = null;
let selectedNpub = null;
let selectedInviteTrust = "COLLEAGUE";
let searchQuery = "";

const AVATAR_GRADIENTS = [
  "linear-gradient(135deg, #6366f1, #8b5cf6)",
  "linear-gradient(135deg, #0ea5e9, #2563eb)",
  "linear-gradient(135deg, #10b981, #059669)",
  "linear-gradient(135deg, #f59e0b, #ea580c)",
  "linear-gradient(135deg, #ec4899, #be185d)",
  "linear-gradient(135deg, #14b8a6, #0d9488)",
];

function avatarGradient(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}

function initials(name) {
  const clean = String(name || "?").trim();
  const parts = clean.split(/[\\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      "X-AgentMesh-Token": API_TOKEN,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function shortNpub(npub) {
  if (!npub || npub.length < 22) return npub || "";
  return npub.slice(0, 12) + "..." + npub.slice(-6);
}

function fmtTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshState() {
  state = await api("/api/state");
  renderTopbar();
  renderSidebar();
  renderActiveInvites();
  renderRelaysList();
  if (selectedNpub) {
    if (!state.contacts.some((c) => c.npub === selectedNpub)) {
      selectedNpub = null;
      renderWelcome();
    } else {
      await loadMessages(selectedNpub);
    }
  } else {
    renderWelcome();
  }
}

function renderTopbar() {
  document.getElementById("myName").textContent = state.node.name;
  document.getElementById("myNpubText").textContent = shortNpub(state.node.npub);
  document.getElementById("myNpub").onclick = async () => {
    await navigator.clipboard.writeText(state.node.npub);
    showToast("ה-npub שלך הועתק ללוח");
  };

  const sw = document.getElementById("masterSwitch");
  const knob = document.getElementById("masterSwitchKnob");
  const label = document.getElementById("masterLabel");
  const strip = document.getElementById("offlineStrip");

  if (state.connectionEnabled) {
    sw.className = "master-switch online";
    knob.className = "switch on";
    label.textContent = "מחובר";
    strip.style.display = "none";
  } else {
    sw.className = "master-switch offline";
    knob.className = "switch off-red";
    label.textContent = "מנותק";
    strip.style.display = "flex";
  }

  const connectedRelays = state.relayStatus.filter((r) => r.connected).length;
  document.getElementById("relaySummary").textContent =
    connectedRelays + "/" + state.relayStatus.length + " relays מחוברים";
  document.getElementById("relayDot").className =
    "pulse-dot " + (state.connectionEnabled && connectedRelays > 0 ? "" : "off");
  document.getElementById("contactCount").textContent = String(state.contacts.length);

  const pendingPill = document.getElementById("pendingGlobalPill");
  if (state.quarantinedPendingCount > 0) {
    pendingPill.style.display = "inline-flex";
    pendingPill.textContent = state.quarantinedPendingCount + " לאישור";
  } else {
    pendingPill.style.display = "none";
  }
}

function renderSidebar() {
  const list = document.getElementById("contactList");
  const q = searchQuery.trim().toLowerCase();
  const filtered = state.contacts.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.npub.toLowerCase().includes(q)
  );

  if (!filtered.length) {
    list.innerHTML =
      '<div style="padding:28px 16px;text-align:center;color:var(--text-muted);font-size:13px;line-height:1.6;">' +
      (state.contacts.length ? "לא נמצאו תוצאות לחיפוש." : "עדיין אין חיבורים.<br/>צור קישור הזמנה או הדבק קישור מחבר.") +
      "</div>";
    return;
  }

  list.innerHTML = filtered.map((c) => {
    const isActive = c.npub === selectedNpub;
    const isBlocked = c.blocked === true;
    const trustPill = c.trust === "TRUSTED_SWARM"
      ? '<span class="pill pill-swarm">SWARM</span>'
      : '<span class="pill pill-colleague">עמית</span>';
    const qBadge = c.quarantinedCount > 0
      ? '<span class="pill pill-quarantine">' + c.quarantinedCount + ' לאישור</span>'
      : "";
    const uBadge = c.unreadCount > 0
      ? '<span class="pill pill-unread">' + c.unreadCount + "</span>"
      : "";

    return '<div class="contact-card ' + (isActive ? "active " : "") + (isBlocked ? "is-blocked" : "") + '" data-select="' + escapeHtml(c.npub) + '">' +
      '<div class="avatar" style="background:' + avatarGradient(c.npub) + '">' +
        escapeHtml(initials(c.name)) +
        '<span class="presence ' + (isBlocked ? "off" : "on") + '"></span>' +
      '</div>' +
      '<div class="contact-info">' +
        '<div class="contact-row-1">' +
          '<span class="contact-name">' + escapeHtml(c.name) + '</span>' +
          '<span class="contact-time">' + fmtTime(c.lastMessageAt) + '</span>' +
        '</div>' +
        '<div class="contact-row-2">' +
          '<span class="contact-preview">' + escapeHtml(isBlocked ? "החיבור מנותק" : (c.lastPayload || shortNpub(c.npub))) + '</span>' +
          uBadge +
        '</div>' +
        '<div class="contact-row-3">' +
          '<div class="badges">' + trustPill + qBadge + '</div>' +
          '<div class="switch sm ' + (isBlocked ? "off-red" : "on") + '" data-toggle="' + escapeHtml(c.npub) + '" title="' + (isBlocked ? "לחץ לחיבור מחדש" : "לחץ לניתוק מהיר") + '"></div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join("");

  list.querySelectorAll("[data-select]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-toggle]")) return;
      selectedNpub = el.getAttribute("data-select");
      renderSidebar();
      loadMessages(selectedNpub);
    });
  });

  list.querySelectorAll("[data-toggle]").forEach((sw) => {
    sw.addEventListener("click", async (e) => {
      e.stopPropagation();
      const npub = sw.getAttribute("data-toggle");
      const contact = state.contacts.find((c) => c.npub === npub);
      if (contact) await togglePeerBlocked(contact);
    });
  });
}

async function togglePeerBlocked(contact) {
  const nextBlocked = !contact.blocked;
  await api("/api/contacts/" + encodeURIComponent(contact.npub), {
    method: "PATCH",
    body: JSON.stringify({ blocked: nextBlocked }),
  });
  showToast(nextBlocked ? ("החיבור עם " + contact.name + " נותק במיידי") : ("החיבור עם " + contact.name + " נפתח מחדש"));
  await refreshState();
}

function renderWelcome() {
  document.getElementById("chatHeader").style.display = "none";
  document.getElementById("composerOuter").style.display = "none";
  document.getElementById("chatMessages").innerHTML =
    '<div class="welcome-wrap">' +
      '<div class="welcome-hero">' +
        '<div class="welcome-icon">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>' +
        '</div>' +
        '<h2>AgentMesh — תקשורת מאובטחת בין סוכני AI</h2>' +
        '<p>שלח קישור הזמנה חד-פעמי כדי לחבר סוכן של חבר או מחשב נוסף שלך. תוכל לפתוח, להשעות או לנתק כל חיבור בלחיצה אחת.</p>' +
        '<div class="welcome-actions">' +
          '<div class="action-card" id="welcomeCreate">' +
            '<div class="action-card-title">🔗 צור קישור הזמנה</div>' +
            '<div class="action-card-sub">ייצר קישור חד-פעמי עם תוקף לשליחה בוואטסאפ או טלגרם</div>' +
          '</div>' +
          '<div class="action-card" id="welcomeJoin">' +
            '<div class="action-card-title">🤝 התחבר מקישור</div>' +
            '<div class="action-card-sub">הדבק קישור שקיבלת מחבר כדי לפתוח ערוץ מוצפן</div>' +
          '</div>' +
        '</div>' +
        '<div class="shield-strip">' +
          '<span class="shield-tag"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>Allowlist קשיח</span>' +
          '<span class="shield-tag"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>הסגר למשימות TASK</span>' +
          '<span class="shield-tag"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>חסימת דליפת סודות DLP</span>' +
        '</div>' +
      '</div>' +
    '</div>';

  document.getElementById("welcomeCreate").onclick = openInviteModal;
  document.getElementById("welcomeJoin").onclick = openJoinModal;
}

async function loadMessages(npub) {
  const contact = state.contacts.find((c) => c.npub === npub);
  if (!contact) return;

  document.getElementById("chatHeader").style.display = "flex";
  document.getElementById("composerOuter").style.display = "flex";

  const av = document.getElementById("chatAvatar");
  av.style.background = avatarGradient(contact.npub);
  av.innerHTML = escapeHtml(initials(contact.name)) + '<span class="presence ' + (contact.blocked ? "off" : "on") + '"></span>';

  document.getElementById("chatPeerName").textContent = contact.name;
  document.getElementById("chatPeerTrust").innerHTML =
    contact.trust === "TRUSTED_SWARM"
      ? '<span class="pill pill-swarm">TRUSTED SWARM</span>'
      : '<span class="pill pill-colleague">COLLEAGUE</span>';
  document.getElementById("chatPeerNpub").textContent = shortNpub(contact.npub);

  const knobConn = document.getElementById("knobPeerConn");
  const labelConn = document.getElementById("labelPeerConn");
  knobConn.className = "switch sm " + (contact.blocked ? "off-red" : "on");
  labelConn.textContent = contact.blocked ? "מנותק" : "מחובר";
  labelConn.style.color = contact.blocked ? "var(--rose)" : "var(--emerald)";
  document.getElementById("pillPeerConn").onclick = () => togglePeerBlocked(contact);

  const knobAppr = document.getElementById("knobPeerApproval");
  knobAppr.className = "switch sm " + (contact.requireApproval ? "on" : "");
  document.getElementById("pillPeerApproval").onclick = async () => {
    await api("/api/contacts/" + encodeURIComponent(contact.npub), {
      method: "PATCH",
      body: JSON.stringify({ requireApproval: !contact.requireApproval }),
    });
    showToast(!contact.requireApproval ? "מעכשיו כל הודעה ממנו תעבור אישור שלך" : "חזרה למדיניות רגילה");
    await refreshState();
  };

  document.getElementById("btnRemovePeer").onclick = async () => {
    if (!confirm("להסיר את " + contact.name + "? כל הודעה עתידית ממנו תיזרק אוטומטית.")) return;
    await api("/api/contacts/" + encodeURIComponent(contact.npub), { method: "DELETE" });
    selectedNpub = null;
    showToast("איש הקשר הוסר");
    await refreshState();
  };

  const disabled = contact.blocked || !state.connectionEnabled;
  const input = document.getElementById("msgInput");
  input.disabled = disabled;
  document.getElementById("btnSend").disabled = disabled;
  input.placeholder = contact.blocked
    ? "החיבור מנותק — הפעל את המתג למעלה כדי לשלוח הודעה"
    : (!state.connectionEnabled ? "הצומת מנותק (OFFLINE)" : "כתוב הודעה אל " + contact.name + "...");
  document.getElementById("composerPeerStatus").textContent = contact.blocked
    ? "קשר מושהה"
    : (contact.trust === "COLLEAGUE" ? "מצב עמית (TASK בהסגר)" : "מצב SWARM אוטונומי");

  const data = await api("/api/messages/" + encodeURIComponent(npub));
  const container = document.getElementById("chatMessages");

  if (!data.messages.length) {
    container.innerHTML =
      '<div class="welcome-wrap" style="max-width:420px;">' +
        '<div class="welcome-hero" style="padding:22px;">' +
          '<h2 style="font-size:17px;">ערוץ מוצפן מוכן מול ' + escapeHtml(contact.name) + '</h2>' +
          '<p>אין עדיין הודעות. כתוב הודעה ראשונה למטה או תן ל-Claude / Cursor לתקשר דרך MCP.</p>' +
        '</div>' +
      '</div>';
    return;
  }

  container.innerHTML = data.messages.map((m) => {
    if (m.status === "quarantined") {
      return '<div class="msg-row quarantined">' +
        '<div class="quarantine-card">' +
          '<div class="quarantine-head">' +
            '<div class="quarantine-title">' +
              '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
              'בקשה בהסגר — ממתינה לאישור שלך (' + escapeHtml(m.type) + ')' +
            '</div>' +
            '<span style="font-family:var(--mono);font-size:11px;color:var(--text-muted);">' + fmtTime(m.timestamp) + '</span>' +
          '</div>' +
          '<div class="quarantine-note">ההודעה הזו <b>מוסתרת לחלוטין מה-AI שלך</b> כדי למנוע הרצה לא מאושרת על המחשב.</div>' +
          '<div class="quarantine-payload">' + escapeHtml(m.payload) + '</div>' +
          '<div class="quarantine-actions">' +
            '<button class="btn-emerald" data-approve="' + escapeHtml(m.id) + '">✓ אשר ושחרר ל-AI שלי</button>' +
            '<button class="btn-danger-soft" data-reject="' + escapeHtml(m.id) + '">✕ דחה לצמיתות</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }

    return '<div class="msg-row ' + m.direction + '">' +
      '<div class="bubble">' +
        '<div class="bubble-header">' +
          '<span class="type-chip">' + escapeHtml(m.type) + '</span>' +
          '<span>hops ' + m.hops + '/' + m.maxHops + ' · ' + fmtTime(m.timestamp) + '</span>' +
        '</div>' +
        '<div class="bubble-body">' + escapeHtml(m.payload) + '</div>' +
      '</div>' +
    '</div>';
  }).join("");

  container.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/quarantine/" + encodeURIComponent(btn.getAttribute("data-approve")) + "/approve", { method: "POST" });
      showToast("אושר! ההודעה שוחררה ל-AI שלך.");
      await refreshState();
    });
  });

  container.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/quarantine/" + encodeURIComponent(btn.getAttribute("data-reject")) + "/reject", { method: "POST" });
      showToast("ההודעה נדחתה ולעולם לא תיחשף ל-AI.");
      await refreshState();
    });
  });

  container.scrollTop = container.scrollHeight;
}

function renderActiveInvites() {
  const section = document.getElementById("activeInvitesSection");
  const wrap = document.getElementById("activeInvitesWrap");
  if (!state.activeInvites.length) {
    section.style.display = "none";
    return;
  }
  section.style.display = "flex";
  wrap.innerHTML = state.activeInvites.map((inv) => {
    const minsLeft = Math.max(1, Math.round((inv.expiresAt - Date.now()) / 60000));
    return '<div class="invite-item">' +
      '<span><b>' + escapeHtml(inv.label || inv.code.slice(0, 8)) + '</b> · ' + inv.defaultTrust + ' · עוד ' + minsLeft + ' דק׳</span>' +
      '<button class="btn-danger-soft" style="padding:3px 9px;font-size:11px;" data-revoke="' + escapeHtml(inv.code) + '">בטל</button>' +
    '</div>';
  }).join("");

  wrap.querySelectorAll("[data-revoke]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/invites/" + encodeURIComponent(btn.getAttribute("data-revoke")), { method: "DELETE" });
      showToast("קישור ההזמנה בוטל");
      await refreshState();
    });
  });
}

function renderRelaysList() {
  const wrap = document.getElementById("relaysList");
  wrap.innerHTML = state.relayStatus.map((r) =>
    '<div class="invite-item" style="direction:ltr;">' +
      '<span style="font-family:var(--mono);font-size:12px;">' + escapeHtml(r.url) + '</span>' +
      '<span class="pill ' + (r.connected ? "pill-swarm" : "pill-blocked") + '">' + (r.connected ? "CONNECTED" : "OFFLINE") + '</span>' +
    '</div>'
  ).join("");
}

// ── MODAL HELPERS & EVENTS ────────────────────────────────
const inviteModal = document.getElementById("inviteModal");
const joinModal = document.getElementById("joinModal");
const relaysModal = document.getElementById("relaysModal");

function openInviteModal() {
  document.getElementById("generatedInviteWrap").style.display = "none";
  inviteModal.classList.add("open");
}
function openJoinModal() {
  document.getElementById("joinLinkInput").value = "";
  document.getElementById("joinError").style.display = "none";
  joinModal.classList.add("open");
  setTimeout(() => document.getElementById("joinLinkInput").focus(), 60);
}

document.getElementById("btnNewInvite").onclick = openInviteModal;
document.getElementById("btnJoinInvite").onclick = openJoinModal;
document.getElementById("btnCloseInvite").onclick = () => inviteModal.classList.remove("open");
document.getElementById("btnCloseInviteX").onclick = () => inviteModal.classList.remove("open");
document.getElementById("btnCloseJoin").onclick = () => joinModal.classList.remove("open");
document.getElementById("btnCloseJoinX").onclick = () => joinModal.classList.remove("open");
document.getElementById("relayIndicator").onclick = () => relaysModal.classList.add("open");
document.getElementById("btnCloseRelays").onclick = () => relaysModal.classList.remove("open");

[inviteModal, joinModal, relaysModal].forEach((m) => {
  m.addEventListener("click", (e) => {
    if (e.target === m) m.classList.remove("open");
  });
});

document.querySelectorAll(".trust-option").forEach((opt) => {
  opt.addEventListener("click", () => {
    document.querySelectorAll(".trust-option").forEach((o) => o.classList.remove("selected"));
    opt.classList.add("selected");
    selectedInviteTrust = opt.getAttribute("data-trust");
  });
});

document.getElementById("invReqApproval").addEventListener("change", (e) => {
  document.getElementById("invReqApprovalKnob").className = "switch sm " + (e.target.checked ? "on" : "");
});

document.getElementById("searchInput").addEventListener("input", (e) => {
  searchQuery = e.target.value;
  renderSidebar();
});

document.getElementById("masterSwitch").addEventListener("click", async () => {
  const next = !state.connectionEnabled;
  await api("/api/connection", { method: "POST", body: JSON.stringify({ enabled: next }) });
  showToast(next ? "החיבור הופעל מחדש" : "הצומת נותק לגמרי (OFFLINE)");
  await refreshState();
});

document.getElementById("btnGenerateInvite").addEventListener("click", async () => {
  try {
    const res = await api("/api/invites", {
      method: "POST",
      body: JSON.stringify({
        label: document.getElementById("invLabel").value,
        trust: selectedInviteTrust,
        ttlMinutes: Number(document.getElementById("invTtl").value),
        requireApproval: document.getElementById("invReqApproval").checked,
      }),
    });
    document.getElementById("generatedInviteText").textContent = res.link;
    document.getElementById("generatedInviteWrap").style.display = "flex";
    await refreshState();
  } catch (err) {
    showToast("שגיאה: " + err.message);
  }
});

document.getElementById("btnCopyInvite").addEventListener("click", async () => {
  const link = document.getElementById("generatedInviteText").textContent;
  await navigator.clipboard.writeText(link);
  showToast("הקישור הועתק! שלח אותו לחבר.");
});

document.getElementById("btnConfirmJoin").addEventListener("click", async () => {
  const errEl = document.getElementById("joinError");
  errEl.style.display = "none";
  const link = document.getElementById("joinLinkInput").value.trim();
  if (!link) return;
  try {
    const res = await api("/api/pair", { method: "POST", body: JSON.stringify({ link }) });
    joinModal.classList.remove("open");
    selectedNpub = res.peerContact.npub;
    showToast("נשלחה בקשת חיבור אל " + res.peerContact.name + "!");
    await refreshState();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.style.display = "block";
  }
});

document.getElementById("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!selectedNpub) return;
  const input = document.getElementById("msgInput");
  const payload = input.value.trim();
  if (!payload) return;
  const type = document.getElementById("msgType").value;
  try {
    await api("/api/send", {
      method: "POST",
      body: JSON.stringify({ to: selectedNpub, type, payload }),
    });
    input.value = "";
    await refreshState();
  } catch (err) {
    showToast("נחסם: " + err.message);
  }
});

function connectEvents() {
  const es = new EventSource("/api/events?token=" + encodeURIComponent(API_TOKEN));
  es.addEventListener("message", () => refreshState());
  es.addEventListener("quarantined", () => {
    showToast("התקבלה הודעה בהסגר — ממתינה לאישור שלך!");
    refreshState();
  });
  es.addEventListener("paired", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast("חיבור חדש נפתח עם " + d.contact.name + "!");
    } catch {}
    refreshState();
  });
  es.addEventListener("pair_accepted", (e) => {
    try {
      const d = JSON.parse(e.data);
      showToast(d.contact.name + " אישר את החיבור!");
    } catch {}
    refreshState();
  });
  es.addEventListener("state_changed", () => refreshState());
}

refreshState().then(connectEvents).catch((err) => showToast("שגיאה בטעינה: " + err.message));
</script>
</body>
</html>`;
}
