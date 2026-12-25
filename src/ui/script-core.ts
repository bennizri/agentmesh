import { icon } from "./icons.js";

/**
 * Browser script, part 1: shared state, theme, API calls and rendering helpers.
 * Every script part is a String.raw template, so regular expressions and "\n"
 * are written exactly as the browser will read them.
 */
export function coreScript(apiToken: string): string {
  return String.raw`
const API_TOKEN = ${JSON.stringify(apiToken)};
let state = null;
let selectedNpub = null;
let currentView = "chat";
let selectedInviteTrust = "COLLEAGUE";
let searchQuery = "";
let lastQrSvg = "";
let refreshInFlight = false;
let refreshQueued = false;

const byId = (id) => document.getElementById(id);

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try { localStorage.setItem("agentmesh-theme", theme); } catch {}
  const btn = byId("btnTheme");
  btn.innerHTML = theme === "dark" ? '${icon("sun", 18)}' : '${icon("moon", 18)}';
  btn.title = theme === "dark" ? "מצב בהיר" : "מצב כהה";
}

(function initTheme() {
  let saved = "light";
  try { saved = localStorage.getItem("agentmesh-theme") || "light"; } catch {}
  applyTheme(saved === "dark" ? "dark" : "light");
})();

byId("btnTheme").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme");
  applyTheme(cur === "dark" ? "light" : "dark");
});

// Each machine keeps one color everywhere, so an owner is recognizable at a glance.
const MACHINE_COLORS = ["#3f5f8a", "#8a4a2f", "#2f6e5e", "#7a4470", "#646420", "#93404a", "#2f6b80", "#5d4f96"];

function machineColor(npub) {
  if (!npub || npub === state.node.npub) return "#4a4a50";
  const byAge = [...state.contacts].sort((a, b) => a.addedAt - b.addedAt);
  const index = byAge.findIndex((c) => c.npub === npub);
  return index < 0 ? "#68686e" : MACHINE_COLORS[index % MACHINE_COLORS.length];
}

function initials(name) {
  const clean = String(name || "?").trim();
  const parts = clean.split(/[\s_-]+/).filter((p) => /[A-Za-z0-9\u0590-\u05FF]/.test(p));
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function avatarHtml(npub, name, size) {
  const label = size === "xs" ? initials(name).slice(0, 1) : initials(name);
  return '<span class="avatar ' + (size || "") + '" style="background:' + machineColor(npub) + '" aria-hidden="true">' + escapeHtml(label) + '</span>';
}

function showToast(msg) {
  const el = byId("toast");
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
  if (res.status === 401) {
    // Server restarted with a fresh session token -> reload cleanly
    saveDraftsForReload();
    window.location.reload();
    throw new Error("Session refreshed");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.reason || ("HTTP " + res.status));
  return data;
}

function shortNpub(npub) {
  if (!npub || npub.length < 22) return npub || "";
  return npub.slice(0, 12) + "..." + npub.slice(-6);
}

// Today shows the hour only; anything older also shows the date.
function fmtTime(ts) {
  if (!ts) return "";
  const date = new Date(ts);
  const time = date.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  return date.toLocaleDateString("he-IL", { day: "numeric", month: "numeric" }) + ", " + time;
}

// Lists have little room: the hour today, only the date before that.
function fmtDay(ts) {
  if (!ts) return "";
  return fmtTime(ts).split(", ")[0];
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Runs a user action. A failure always reaches the user, and a second click while
// the first request is still on its way does nothing.
const inFlight = new Set();
async function run(key, failed, action) {
  if (inFlight.has(key)) return;
  inFlight.add(key);
  try {
    await action();
  } catch (err) {
    showToast(failed + ": " + err.message);
  } finally {
    inFlight.delete(key);
  }
}

// State refreshes every 2.5 seconds. Touch the page only when the markup really
// changed, and put focus, cursor and scroll back where the user left them.
function patchHtml(el, html, beforeFocus) {
  if (el._html === html) return;
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  const cursor = active && active.tagName === "TEXTAREA" ? [active.selectionStart, active.selectionEnd] : null;
  const scrollTop = el.scrollTop;
  el._html = html;
  el.innerHTML = html;
  el.scrollTop = scrollTop;
  if (beforeFocus) beforeFocus(el);
  if (active) restoreFocus(el, active.getAttribute("data-focus"), cursor);
}

// The focused control may be gone, like a claim button after the claim. Focus then
// stays on the area it was in, so the keyboard does not start over from the top.
function restoreFocus(el, focusKey, cursor) {
  const next = focusKey ? el.querySelector('[data-focus="' + CSS.escape(focusKey) + '"]') : null;
  if (!next) el.tabIndex = -1;
  (next || el).focus({ preventScroll: true });
  if (next && cursor) next.setSelectionRange(cursor[0], cursor[1]);
}

function setPill(id, text) {
  const el = byId(id);
  el.style.display = text ? "inline-flex" : "none";
  el.textContent = text || "";
}
`;
}
