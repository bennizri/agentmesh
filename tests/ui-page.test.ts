import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";
import { MessageStore } from "../src/storage.js";
import { renderAppHtml } from "../src/ui-template.js";
import { listBoardTasks } from "../src/ui/board-tasks.js";

const html = renderAppHtml("test-token");
const script = html.slice(html.lastIndexOf("<script>") + "<script>".length, html.lastIndexOf("</script>"));
const markup = html.slice(html.indexOf("<body>"), html.lastIndexOf("<script>"));

const ME = "npub1me";
const PEER = { npub: "npub1peer", name: "win-rig", tags: ["backend"], trust: "TRUSTED_SWARM", blocked: false, addedAt: 1 };
const COLLEAGUE = { npub: "npub1danny", name: "danny", tags: [], trust: "COLLEAGUE", blocked: false, addedAt: 2 };
const BLOCKED = { npub: "npub1old", name: "old-mac", tags: ["backend"], trust: "TRUSTED_SWARM", blocked: true, addedAt: 3 };

interface FakeElement {
  value: string;
  checked: boolean;
  [key: string]: unknown;
}

/** Runs the page's rendering code without a browser; elements are inert stubs. */
function loadPageFunctions(): { run: (code: string) => unknown; element: (id: string) => FakeElement } {
  const elements = new Map<string, FakeElement>();
  const element = (id: string): FakeElement => {
    const known = elements.get(id);
    if (known) return known;
    const created: FakeElement = { value: "", checked: false, addEventListener: () => {}, style: {} };
    elements.set(id, created);
    return created;
  };
  const context = vm.createContext({
    document: {
      getElementById: element,
      documentElement: { setAttribute: () => {}, getAttribute: () => "light" },
    },
    window: { addEventListener: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
  });
  const renderingCode = script.slice(0, script.indexOf("let serverReachable"));
  const boardCode = script.slice(script.indexOf("function machineWorkHtml"), script.indexOf("const inviteModal"));
  vm.runInContext(renderingCode + boardCode, context);
  context.fixture = { connectionEnabled: true, node: { npub: ME, name: "me", tags: [] }, contacts: [PEER, COLLEAGUE, BLOCKED], tasks: [] };
  vm.runInContext("state = fixture", context);
  return { run: (code) => vm.runInContext(code, context), element };
}

function task(overrides: Record<string, unknown>): string {
  return JSON.stringify({
    threadId: "t1", title: "Fix the build.", status: "OPEN", creatorNpub: PEER.npub, creatorName: PEER.name,
    claimedByNpub: null, claimedByName: null, result: null, targetTag: null, createdAt: 1, updatedAt: 1, ...overrides,
  });
}

describe("Web UI page", () => {
  it("offers two reply modes, one of them active", () => {
    assert.match(markup, /id="btnReplyAsk" aria-pressed="true"/);
    assert.match(markup, /id="btnReplyAuto" aria-pressed="false"/);
  });

  it("has an inline script the browser can parse", () => {
    assert.doesNotThrow(() => new vm.Script(script));
    assert.match(script, /const API_TOKEN = "test-token";/);
  });

  it("defines every element the script looks up, once", () => {
    const wanted = new Set([...script.matchAll(/byId\("([^"]+)"\)/g)].map((m) => m[1]!));
    const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
    assert.deepEqual([...wanted].filter((id) => !ids.includes(id)), []);
    assert.equal(new Set(ids).size, ids.length, "duplicate element ids");
    assert.ok(wanted.size > 60);
  });

  it("shows the Swarm board as a main view with three columns, not a dialog", () => {
    assert.match(markup, /<main class="board-view" id="boardView"/);
    assert.doesNotMatch(markup, /swarmModal/);
    for (const status of ["OPEN", "CLAIMED", "DONE"]) {
      assert.ok(markup.includes(`id="columnCards${status}"`), status);
    }
  });

  it("loads nothing from outside the node", () => {
    assert.deepEqual([...html.matchAll(/(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]), []);
    assert.doesNotMatch(html, /@import|url\(/);
  });
});

describe("Swarm board rendering", () => {
  it("escapes text from peers and lets each text pick its own direction", () => {
    const page = loadPageFunctions();
    const evil = '<img src=x onerror="alert(1)">';
    const card = String(page.run(`taskCardHtml(${task({
      title: evil, status: "DONE", result: evil, targetTag: evil, creatorName: evil, claimedByNpub: PEER.npub, claimedByName: evil,
    })})`));
    assert.ok(!card.includes("<img"));
    assert.match(card, /class="user-text task-title" dir="auto"/);
    assert.match(card, /task-result"><div class="user-text " dir="auto"/);
  });

  it("offers claim on open tasks, finish on claimed tasks and nothing on done tasks", () => {
    const page = loadPageFunctions();
    const card = (status: string) => String(page.run(`taskCardHtml(${task({ status, claimedByNpub: PEER.npub })})`));
    assert.match(card("OPEN"), /data-claim-task="t1"/);
    assert.match(card("CLAIMED"), /data-done-task="t1"/);
    assert.doesNotMatch(card("DONE"), /data-claim-task|data-done-task/);
  });

  it("labels a done task as failed only when its result starts with FAILED:", () => {
    const page = loadPageFunctions();
    const card = (overrides: Record<string, unknown>) =>
      String(page.run(`taskCardHtml(${task({ status: "DONE", claimedByNpub: PEER.npub, ...overrides })})`));
    const failedLabel = /class="pill pill-blocked">.*?נכשל<\/span>/;
    const failed = card({ result: "FAILED: tests did not pass" });
    assert.match(failed, failedLabel);
    assert.match(failed, /class="task-card is-done is-failed"/);
    assert.doesNotMatch(failed, /הושלמה/);
    assert.match(card({ result: "FAILED: no owner", claimedByNpub: null }), failedLabel);
    for (const other of [{ result: "Fixed the FAILED: message" }, { result: null }, { status: "CLAIMED", result: "FAILED: x" }]) {
      assert.doesNotMatch(card(other), /נכשל|is-failed/);
    }
  });

  it("lists the same recipients the server would send to", () => {
    const page = loadPageFunctions();
    const names = () => page.run("broadcastRecipients().map((c) => c.name).join()");
    assert.equal(names(), "win-rig");
    page.element("swarmIncludeColleagues").checked = true;
    assert.equal(names(), "win-rig,danny");
    page.element("swarmTagInput").value = "Backend";
    assert.equal(names(), "win-rig");
  });

  it("keeps an old open task on the board behind a long finished history", () => {
    const store = new MessageStore(":memory:");
    try {
      const add = (threadId: string) =>
        store.recordBroadcastTask({ threadId, title: threadId, creatorNpub: ME, participants: [] });
      add("old-open");
      for (let i = 0; i < 60; i++) {
        add(`done-${i}`);
        store.markTaskDoneLocally(`done-${i}`, ME, "ok");
      }
      const tasks = listBoardTasks(store);
      assert.equal(tasks.filter((t) => t.status === "OPEN").length, 1);
      assert.equal(tasks.filter((t) => t.status === "DONE").length, 50);
    } finally {
      store.close();
    }
  });
});
