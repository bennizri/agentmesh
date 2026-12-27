import { BASE_STYLES } from "./ui/styles-base.js";
import { SHELL_STYLES } from "./ui/styles-shell.js";
import { CHAT_STYLES } from "./ui/styles-chat.js";
import { DIALOG_STYLES } from "./ui/styles-dialogs.js";
import { BOARD_STYLES } from "./ui/styles-board.js";
import { renderTopbarMarkup } from "./ui/markup-shell.js";
import { renderChatViewMarkup } from "./ui/markup-chat.js";
import { renderBoardViewMarkup } from "./ui/markup-board.js";
import { renderInviteDialogsMarkup } from "./ui/markup-invites.js";
import { renderConfirmDialogMarkup } from "./ui/markup-confirm.js";
import { renderHealthDialogMarkup } from "./ui/markup-health.js";
import { coreScript } from "./ui/script-core.js";
import { SHELL_SCRIPT } from "./ui/script-shell.js";
import { SIDEBAR_SCRIPT } from "./ui/script-sidebar.js";
import { CHAT_SCRIPT } from "./ui/script-chat.js";
import { DRAFTS_SCRIPT } from "./ui/script-drafts.js";
import { MESSAGES_SCRIPT } from "./ui/script-messages.js";
import { MACHINES_SCRIPT } from "./ui/script-machines.js";
import { BOARD_SCRIPT } from "./ui/script-board.js";
import { DIALOGS_SCRIPT } from "./ui/script-dialogs.js";
import { INVITES_SCRIPT } from "./ui/script-invites.js";
import { QR_SCRIPT } from "./ui/script-qr.js";
import { HEALTH_SCRIPT } from "./ui/script-health.js";
import { EVENTS_SCRIPT } from "./ui/script-events.js";

const STYLES = [BASE_STYLES, SHELL_STYLES, CHAT_STYLES, DIALOG_STYLES, BOARD_STYLES].join("");

/** All parts share one scope in the page. EVENTS_SCRIPT starts the app, so it stays last. */
function renderScript(apiToken: string): string {
  return [
    coreScript(apiToken),
    SHELL_SCRIPT,
    SIDEBAR_SCRIPT,
    CHAT_SCRIPT,
    DRAFTS_SCRIPT,
    MESSAGES_SCRIPT,
    MACHINES_SCRIPT,
    BOARD_SCRIPT,
    DIALOGS_SCRIPT,
    INVITES_SCRIPT,
    QR_SCRIPT,
    HEALTH_SCRIPT,
    EVENTS_SCRIPT,
  ].join("");
}

export function renderAppHtml(apiToken: string): string {
  return `<!DOCTYPE html>
<html lang="he" dir="rtl" data-theme="light">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>AgentMesh</title>
<style>${STYLES}</style>
</head>
<body>
<div class="app">${renderTopbarMarkup()}${renderChatViewMarkup()}${renderBoardViewMarkup()}
</div>${renderInviteDialogsMarkup()}${renderHealthDialogMarkup()}${renderConfirmDialogMarkup()}
<div class="toast" id="toast" role="status"></div>
<script src="/vendor/jsqr.js"></script>
<script>${renderScript(apiToken)}</script>
</body>
</html>`;
}
