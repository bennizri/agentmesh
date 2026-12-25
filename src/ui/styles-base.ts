/** Color tokens, page reset, buttons, switches and form fields shared by every screen. */
export const BASE_STYLES = `
  :root,
  [data-theme="light"] {
    color-scheme: light;
    --bg: #f3f3f4;
    --surface: #ffffff;
    --surface-2: #f7f7f8;
    --surface-hover: #ededef;
    --surface-active: #e9effc;
    --border: rgba(23, 23, 23, 0.1);
    --border-strong: rgba(23, 23, 23, 0.2);
    --text: #171717;
    --text-secondary: #4d4d52;
    --text-muted: #68686e;

    --accent: #2355c4;
    --accent-hover: #1b469f;
    --accent-soft: #e9effc;
    --accent-border: #b4c7f0;
    --on-accent: #ffffff;

    --emerald: #14703c;
    --emerald-bright: #1f9254;
    --emerald-soft: #e8f5ed;
    --emerald-border: #b0d9c0;
    --amber: #8a5300;
    --amber-bright: #d38a14;
    --amber-soft: #fdf4e2;
    --amber-border: #ebcb8e;
    --rose: #b3261e;
    --rose-soft: #fcecea;
    --rose-border: #efbcb7;

    --bubble-out: #dfe8fb;
    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);
    --shadow-lg: 0 16px 48px rgba(0, 0, 0, 0.16);
    --switch-off: #85858c;
    --field-border: #8a8a90;
    --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "Heebo", "Noto Sans Hebrew", "Rubik", Roboto, sans-serif;
    --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
    --ease: cubic-bezier(0.2, 0, 0, 1);
  }

  [data-theme="dark"] {
    color-scheme: dark;
    --bg: #111112;
    --surface: #1a1a1c;
    --surface-2: #222225;
    --surface-hover: #2b2b2f;
    --surface-active: #222c42;
    --border: rgba(237, 237, 237, 0.1);
    --border-strong: rgba(237, 237, 237, 0.22);
    --text: #ededed;
    --text-secondary: #b3b3b9;
    --text-muted: #97979e;

    --accent: #8fb0ff;
    --accent-hover: #abc4ff;
    --accent-soft: #222c42;
    --accent-border: #435a8c;
    --on-accent: #101728;

    --emerald: #6fcf97;
    --emerald-bright: #35a567;
    --emerald-soft: #1a2c21;
    --emerald-border: #2f5a40;
    --amber: #f0bb62;
    --amber-bright: #d99a2f;
    --amber-soft: #30271a;
    --amber-border: #665026;
    --rose: #f3938b;
    --rose-soft: #341f1e;
    --rose-border: #6d3a36;

    --bubble-out: #26334f;
    --shadow-sm: none;
    --shadow-lg: 0 16px 48px rgba(0, 0, 0, 0.5);
    --switch-off: #76767e;
    --field-border: #76767e;
  }

  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  h1, h2, h3, p { margin: 0; }
  .icon { flex-shrink: 0; }
  .ltr { direction: ltr; unicode-bidi: isolate; }
  .mono { font-family: var(--mono); font-size: 12px; }
  [hidden] { display: none !important; }

  /* Text people and agents wrote: every line picks its own direction, so English
     keeps its full stop on the right and Hebrew keeps it on the left. */
  .user-text {
    unicode-bidi: plaintext;
    text-align: start;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  /* An empty field has no text to pick a direction from, so its hint follows the page. */
  input.user-text:placeholder-shown, textarea.user-text:placeholder-shown { direction: rtl; }

  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 4px; }

  .modal:focus, [tabindex="-1"]:focus { outline: none; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  button {
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    min-height: 36px;
    border-radius: 8px;
    padding: 0 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    white-space: nowrap;
    transition: background-color 120ms var(--ease), border-color 120ms var(--ease), color 120ms var(--ease);
  }
  button:hover:not(:disabled) { background: var(--surface-hover); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }

  .btn-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .btn-primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
  .btn-small { min-height: 32px; font-size: 13px; }
  .btn-icon { width: 36px; padding: 0; }
  .btn-ghost { background: transparent; border-color: transparent; color: var(--text-secondary); }
  .btn-ghost:hover:not(:disabled) { color: var(--text); }
  .btn-danger { background: var(--rose); border-color: var(--rose); color: var(--surface); }
  .btn-danger:hover:not(:disabled) { background: var(--rose); opacity: 0.9; }
  .btn-danger-soft { background: transparent; border-color: var(--rose-border); color: var(--rose); }
  .btn-danger-soft:hover:not(:disabled) { background: var(--rose-soft); }
  .btn-link {
    min-height: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--accent);
    font-size: 13px;
  }
  .btn-link:hover:not(:disabled) { background: transparent; text-decoration: underline; }

  .switch {
    position: relative;
    display: inline-block;
    width: 32px;
    height: 20px;
    border-radius: 10px;
    background: var(--switch-off);
    transition: background-color 120ms var(--ease);
    flex-shrink: 0;
  }
  .switch::after {
    content: "";
    position: absolute;
    inset-block-start: 2px;
    inset-inline-start: 2px;
    width: 16px;
    height: 16px;
    border-radius: 8px;
    background: #ffffff;
    transition: transform 120ms var(--ease);
  }
  .switch.on { background: var(--emerald-bright); }
  .switch.on::after { transform: translateX(-12px); }
  .switch.off-red { background: var(--rose); }

  .control-pill {
    font-weight: 400;
    color: var(--text-secondary);
    user-select: none;
  }
  .control-pill:hover { color: var(--text); }

  .field { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .field label, .field-label { font-size: 13px; font-weight: 500; color: var(--text-secondary); }
  .field input, .field select, .field textarea {
    width: 100%;
    min-height: 40px;
    background: var(--surface);
    border: 1px solid var(--field-border);
    border-radius: 8px;
    padding: 8px 12px;
    color: var(--text);
    font: inherit;
  }
  ::placeholder { color: var(--text-muted); opacity: 1; }
  .field input:focus, .field select:focus, .field textarea:focus {
    border-color: var(--accent);
    outline: 2px solid var(--accent-border);
    outline-offset: 0;
  }

  .pill {
    font-size: 12px;
    line-height: 20px;
    padding: 0 8px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .pill-colleague { background: var(--amber-soft); color: var(--amber); }
  .pill-swarm { background: var(--emerald-soft); color: var(--emerald); }
  .pill-blocked { background: var(--rose-soft); color: var(--rose); }
  .pill-unread { background: var(--accent); color: var(--on-accent); }
  .pill-quarantine { background: var(--amber-soft); color: var(--amber); font-weight: 600; }
  .pill-tag { background: var(--surface-2); color: var(--text-secondary); border: 1px solid var(--border); line-height: 18px; display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }

  .avatar {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 600;
    font-size: 14px;
    color: #ffffff;
    flex-shrink: 0;
  }
  .avatar.sm { width: 32px; height: 32px; border-radius: 8px; font-size: 12px; }
  .avatar.xs { width: 20px; height: 20px; border-radius: 5px; font-size: 11px; }

  .toast {
    position: fixed;
    inset-block-end: 24px;
    left: 50%;
    transform: translate(-50%, 8px);
    max-width: min(560px, calc(100vw - 32px));
    background: var(--text);
    color: var(--surface);
    padding: 12px 16px;
    border-radius: 10px;
    font-size: 14px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 160ms var(--ease), transform 160ms var(--ease);
    z-index: 100;
  }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }

  /* Very short windows and high zoom: the page scrolls instead of hiding controls. */
  @media (max-height: 480px) {
    html, body { overflow: auto; }
    .app { height: auto; min-height: 100vh; }
    .contact-list, .chat-messages, .board-view, .board-inner, .machines { flex: none; max-height: none; overflow: visible; }
  }

  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
`;
