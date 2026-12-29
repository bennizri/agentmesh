/** Swarm board: machines column, task composer, three columns and task cards. */
export const BOARD_STYLES = `
  .board-view { flex: 1; min-height: 0; display: grid; grid-template-columns: 320px minmax(0, 1fr); }
  .board-inner { min-width: 0; min-height: 0; overflow-y: auto; padding: 24px; display: flex; flex-direction: column; gap: 16px; }

  .machine-rail {
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-inline-end: 1px solid var(--border);
  }
  .rail-title { padding: 16px 16px 8px; font-size: 15px; font-weight: 600; }
  .rail-actions { display: flex; flex-direction: column; gap: 4px; padding: 12px 16px 16px; border-block-start: 1px solid var(--border); }

  .machines { flex: 1; min-height: 0; overflow-y: auto; }
  .machine {
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 12px;
    width: 100%;
    min-width: 0;
    padding: 12px 16px;
    border: 0;
    border-radius: 0;
    background: transparent;
    text-align: start;
    white-space: normal;
    font-weight: 400;
  }
  .machine + .machine { border-block-start: 1px solid var(--border); }
  .machine:focus-visible { outline-offset: -2px; }
  .machine .avatar { width: 32px; height: 32px; border-radius: 8px; font-size: 13px; }
  .machine-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .machine-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .machine-name { font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .machine-state { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-secondary); flex-shrink: 0; }
  .machine-state .lamp { width: 8px; height: 8px; border-radius: 4px; background: var(--emerald-bright); }
  .machine-state.off { color: var(--rose); }
  .machine-state.off .lamp { background: var(--rose); }
  .machine-work { display: flex; gap: 4px; font-size: 13px; color: var(--text-secondary); white-space: nowrap; }
  .machine-work bdi { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .machine-work.busy { color: var(--text); }
  .machine-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; min-height: 20px; }
  .machine-own, .machine-time { font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .machine-own { margin-inline-end: 4px; }

  .board-notice {
    display: flex;
    align-items: center;
    gap: 12px;
    padding-block: 8px;
    padding-inline: 16px 8px;
    border-radius: 10px;
    background: var(--amber-soft);
    color: var(--amber);
    font-size: 14px;
  }
  .board-notice button { margin-inline-start: auto; flex-shrink: 0; }

  .task-composer { background: var(--surface); border: 1px solid var(--field-border); border-radius: 12px; }
  .task-composer:focus-within { border-color: var(--accent); }
  .task-composer-line { display: flex; align-items: flex-end; gap: 8px; padding: 8px; }
  .task-composer textarea {
    flex: 1;
    min-width: 0;
    height: 40px;
    min-height: 40px;
    max-height: 240px;
    padding: 8px;
    border: 0;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 15px;
    line-height: 24px;
    resize: none;
    outline: none;
  }
  .task-composer-line button { min-height: 40px; }
  .task-composer-bar { display: none; align-items: center; flex-wrap: wrap; gap: 8px 16px; padding: 8px 16px; border-block-start: 1px solid var(--border); }
  .task-composer:focus-within .task-composer-bar, .task-composer.open .task-composer-bar { display: flex; }
  .task-composer-bar label { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-secondary); }
  .task-composer-bar input[type="text"] {
    width: 128px;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--field-border);
    border-radius: 6px;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: 13px;
  }
  .task-composer-bar input[type="checkbox"] { width: 16px; height: 16px; margin: 0; accent-color: var(--accent); }
  .task-recipients { flex: 1; min-width: 160px; font-size: 13px; color: var(--text-secondary); }
  .task-recipients.none { color: var(--amber); }

  .columns { flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; min-height: 360px; }
  .column { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .column-head { display: flex; align-items: center; gap: 8px; padding: 8px 4px 12px; border-block-end: 1px solid var(--border-strong); }
  .column-head h2 { font-size: 15px; font-weight: 600; }
  .column-code { font-family: var(--mono); font-size: 12px; color: var(--text-muted); }
  .column-count { margin-inline-start: auto; font-size: 15px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .column-cards { flex: 1 1 0; min-height: 0; overflow-y: auto; padding: 12px 0; display: flex; flex-direction: column; gap: 8px; }
  .column-empty { padding: 24px 4px; font-size: 14px; color: var(--text-muted); }

  /* The ring fills as the work advances: empty, half, full. */
  .ring { width: 14px; height: 14px; border-radius: 7px; border: 2px solid var(--text-muted); flex-shrink: 0; }
  .ring.claimed { border-color: var(--amber-bright); background: linear-gradient(to left, var(--amber-bright) 50%, transparent 50%); }
  .ring.done { border-color: var(--emerald-bright); background: var(--emerald-bright); }

  .task-card {
    flex-shrink: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .task-title { font-size: 14px; line-height: 1.55; font-weight: 500; }
  .task-card.is-done .task-title { font-weight: 400; color: var(--text-secondary); }
  .clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
  .task-text { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
  .task-text > .user-text { width: 100%; }
  .task-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 13px; color: var(--text-secondary); }
  .task-owner { display: inline-flex; align-items: center; gap: 8px; color: var(--text); font-weight: 500; }
  .task-time { margin-inline-start: auto; font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .task-result { width: 100%; background: var(--emerald-soft); border-radius: 6px; padding: 8px 12px; font-size: 13px; line-height: 1.55; }
  .task-card.is-failed .task-result { background: var(--rose-soft); }
  .task-from { flex: 1 1 136px; min-width: 0; }
  .task-foot .pill-tag { flex-shrink: 1; max-width: 40%; }
  .task-foot button { flex-shrink: 0; }
  .task-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--text-muted); }
  .done-form { display: flex; flex-direction: column; gap: 8px; }
  .done-form-actions { display: flex; gap: 8px; }

  /* Narrower windows: the machines column becomes one row above the tasks. */
  @media (max-width: 1100px) {
    .board-view { display: block; overflow-y: auto; }
    .board-inner { overflow: visible; padding: 16px; }
    .machine-rail { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; border-inline-end: 0; border-block-end: 1px solid var(--border); }
    .rail-title { padding: 8px 16px; }
    .rail-actions { grid-area: 1 / 2; flex-direction: row; padding: 8px 16px; border: 0; }
    .machines { grid-area: 2 / 1 / 3 / 3; display: flex; overflow-x: auto; border-block-start: 1px solid var(--border); }
    .machine { flex: 0 0 264px; }
    .machine + .machine { border-block-start: 0; border-inline-start: 1px solid var(--border); }
  }
  /* Short windows: let the page scroll instead of squeezing the columns. */
  @media (max-height: 640px), (max-width: 1100px) {
    .columns { flex: none; min-height: 0; align-items: start; }
    .column-cards { flex: none; overflow: visible; }
  }
  @media (max-width: 820px) {
    .columns { grid-template-columns: minmax(0, 1fr); }
    .rail-title { padding-inline-end: 0; }
    .rail-actions { gap: 0; padding-inline-start: 0; }
  }
`;
