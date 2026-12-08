import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createStorage } from "./helpers.js";

function matchSingle(node, sel) {
  sel = sel.trim();
  if (sel.includes(",")) {
    return sel.split(",").some((part) => matchSingle(node, part));
  }
  const tagMatch = sel.match(/^[a-zA-Z0-9_-]+/);
  if (tagMatch && node.tagName !== tagMatch[0].toUpperCase()) return false;
  if (sel.includes("#")) {
    const idMatch = sel.match(/#([a-zA-Z0-9_-]+)/);
    if (idMatch && node.id !== idMatch[1]) return false;
  }
  if (sel.includes(".")) {
    const classMatch = sel.match(/\.([a-zA-Z0-9_-]+)/);
    if (classMatch && !node.classList.contains(classMatch[1])) return false;
  }
  if (sel.includes("[role=")) {
    const roleMatch = sel.match(/\[role=['"]?([^'"\]]+)['"]?\]/);
    if (roleMatch && node.getAttribute("role") !== roleMatch[1]) return false;
  }
  return true;
}

// Create minimal mock DOM environment for unit testing
function createMockElement(tagName, { id = "", className = "", attrs = {}, textContent = "", offsetWidth = 200 } = {}) {
  const attributes = { ...attrs };
  let shadowRoot = null;
  const children = [];
  let currentClass = className;
  let connected = true;

  const classList = {
    contains(c) {
      return currentClass.split(/\s+/).includes(c);
    },
    add(...classes) {
      for (const c of classes) {
        if (!this.contains(c)) currentClass = (currentClass + " " + c).trim();
      }
    },
    remove(...classes) {
      currentClass = currentClass.split(/\s+/).filter((x) => !classes.includes(x)).join(" ");
    },
    toggle(c, force) {
      const exists = this.contains(c);
      const shouldHave = force !== undefined ? force : !exists;
      if (shouldHave) this.add(c);
      else this.remove(c);
    }
  };

  const el = {
    tagName: tagName.toUpperCase(),
    id,
    offsetWidth,
    style: {},
    get className() {
      return currentClass;
    },
    set className(val) {
      currentClass = val;
    },
    classList,
    textContent,
    parentNode: null,
    parentElement: null,
    children,
    get isConnected() {
      return connected;
    },
    set isConnected(val) {
      connected = val;
    },
    get shadowRoot() {
      return shadowRoot;
    },
    attachShadow() {
      shadowRoot = createMockShadowRoot(el);
      return shadowRoot;
    },
    getAttribute(name) {
      return attributes[name] ?? null;
    },
    setAttribute(name, val) {
      attributes[name] = String(val);
    },
    hasAttribute(name) {
      return name in attributes;
    },
    removeAttribute(name) {
      delete attributes[name];
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const results = [];
      function match(node) {
        if (!node) return;
        if (node !== el && matchSingle(node, sel)) {
          results.push(node);
        }
        for (const child of node.children || []) match(child);
      }
      match(this);
      return results;
    },
    appendChild(child) {
      child.parentNode = this;
      child.parentElement = this;
      child.isConnected = true;
      children.push(child);
      return child;
    },
    insertAdjacentElement(pos, sibling) {
      if (!this.parentElement) return sibling;
      const siblings = this.parentElement.children;
      const idx = siblings.indexOf(this);
      sibling.parentNode = this.parentNode;
      sibling.parentElement = this.parentElement;
      sibling.isConnected = true;
      if (pos === "afterend" && idx >= 0) {
        siblings.splice(idx + 1, 0, sibling);
      } else if (pos === "beforebegin" && idx >= 0) {
        siblings.splice(idx, 0, sibling);
      } else {
        siblings.push(sibling);
      }
      return sibling;
    },
    remove() {
      connected = false;
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
    },
    addEventListener() {},
    removeEventListener() {},
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchSingle(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    click() {
      if (this.onclick) this.onclick();
    },
    focus() {},
    getRootNode() {
      let cur = this;
      while (cur.parentNode) {
        cur = cur.parentNode;
      }
      return cur;
    },
    checkVisibility() {
      return true;
    },
    getBoundingClientRect() {
      return { width: offsetWidth, height: 30, top: 10, left: 10 };
    }
  };
  return el;
}

function createMockShadowRoot(host) {
  const children = [];
  const root = {
    host,
    children,
    parentNode: null,
    appendChild(child) {
      child.parentNode = root;
      child.parentElement = host;
      child.isConnected = true;
      children.push(child);
      return child;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const results = [];
      function match(node) {
        if (!node) return;
        if (node !== root && matchSingle(node, sel)) {
          results.push(node);
        }
        for (const child of node.children || []) match(child);
      }
      for (const child of children) match(child);
      return results;
    },
    getRootNode() {
      return root;
    }
  };
  return root;
}

function createEnterpriseHarness({
  pathname = "/home",
  autoStart = false,
  localStorageRef = createStorage(),
  sessionStorageRef = createStorage()
} = {}) {
  const winListeners = new Map();
  const docListeners = new Map();
  const documentBody = createMockElement("BODY");
  const documentHead = createMockElement("HEAD");
  const documentElement = createMockElement("HTML");
  documentElement.appendChild(documentHead);
  documentElement.appendChild(documentBody);

  const document = {
    body: documentBody,
    head: documentHead,
    documentElement,
    createElement(tag) {
      return createMockElement(tag);
    },
    createElementNS(_ns, tag) {
      return createMockElement(tag);
    },
    createTreeWalker(root) {
      const nodes = [];
      function collect(n) {
        for (const c of n.children || []) {
          nodes.push(c);
          collect(c);
        }
      }
      collect(root);
      let idx = 0;
      return {
        nextNode() {
          return nodes[idx++] || null;
        }
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of docListeners.get(type) || []) fn(event);
    }
  };

  const origPushState = () => {};
  const origReplaceState = () => {};
  const history = {
    pushState: origPushState,
    replaceState: origReplaceState
  };

  const windowObj = {
    top: null,
    location: {
      href: `https://vertexaisearch.cloud.google.com${pathname}`,
      pathname
    },
    sessionStorage: sessionStorageRef,
    localStorage: localStorageRef,
    history,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of winListeners.get(evt.type) || []) fn(evt);
    },
    dispatch(type, evt = { type }) {
      for (const fn of winListeners.get(type) || []) fn(evt);
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  windowObj.top = windowObj;

  const chrome = autoStart
    ? { runtime: { id: "test-ext", getURL: (p) => "chrome-ext://" + p } }
    : { runtime: { getURL: (p) => "chrome-ext://" + p } };

  const sandbox = {
    window: windowObj,
    document,
    sessionStorage: sessionStorageRef,
    localStorage: localStorageRef,
    history,
    chrome,
    NodeFilter: { SHOW_ELEMENT: 1 },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    console,
    Date,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };

  const loadScript = (filename) => {
    const code = fs.readFileSync(path.resolve(process.cwd(), filename), "utf8");
    vm.runInNewContext(code, sandbox);
  };

  loadScript("dom-adapter.js");
  loadScript("page-lifecycle.js");
  loadScript("content.js");

  return {
    window: windowObj,
    document,
    history,
    origPushState,
    origReplaceState,
    chrome,
    sessionStorage: sessionStorageRef,
    localStorage: localStorageRef,
    DomAdapter: windowObj.DomAdapter,
    PageLifecycle: windowObj.PageLifecycle,
    ModelSelector: windowObj.ModelSelector,
    SessionStore: windowObj.SessionStore,
    TempChatController: windowObj.TempChatController
  };
}

test("DomAdapter.find: fast path early returns first match when all=false", () => {
  const h = createEnterpriseHarness();
  const btn1 = createMockElement("BUTTON", { id: "b1", className: "target-btn" });
  const btn2 = createMockElement("BUTTON", { id: "b2", className: "target-btn" });
  h.document.body.appendChild(btn1);
  h.document.body.appendChild(btn2);

  const found = h.DomAdapter.find((el) => el.classList?.contains?.("target-btn"));
  assert.equal(found?.id, "b1", "Single find returns first matching element");

  const allFound = h.DomAdapter.find((el) => el.classList?.contains?.("target-btn"), h.document.body, { all: true });
  assert.equal(allFound.length, 2, "All find returns all matching elements");
});

test("DomAdapter.find: navigates open ShadowRoot seamlessly", () => {
  const h = createEnterpriseHarness();
  const hostEl = createMockElement("UCS-SEARCH-BAR");
  const shadow = hostEl.attachShadow();
  const innerBtn = createMockElement("MD-TEXT-BUTTON", { id: "model-selector-menu-anchor" });
  shadow.appendChild(innerBtn);
  h.document.body.appendChild(hostEl);

  const found = h.DomAdapter.find((el) => el.id === "model-selector-menu-anchor");
  assert.equal(found?.id, "model-selector-menu-anchor", "Finds element inside open shadow DOM");
});

test("DomAdapter.click disables md-ripple temporarily to prevent scale(Infinity) warning", async () => {
  const h = createEnterpriseHarness();
  const item = createMockElement("MD-MENU-ITEM");
  const shadow = item.attachShadow();
  const ripple = createMockElement("MD-RIPPLE");
  ripple.disabled = false;
  shadow.appendChild(ripple);

  const innerLi = createMockElement("LI", { id: "item" });
  let innerClicked = false;
  innerLi.onclick = () => {
    innerClicked = true;
    assert.equal(ripple.disabled, true, "Ripple must be disabled during inner element click");
  };
  shadow.appendChild(innerLi);

  h.DomAdapter.click(item);
  assert.equal(innerClicked, true, "Inner item was activated");

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(ripple.disabled, false, "Ripple re-enabled after click execution");
});

test("PageLifecycle: fires unload on pagehide only, does not patch history, and cleans up on teardown", () => {
  const h = createEnterpriseHarness({ autoStart: false });
  h.chrome.runtime.id = "test-ext";

  let unloadCount = 0;
  h.PageLifecycle.onUnload(() => {
    unloadCount += 1;
  });
  h.PageLifecycle.start();

  // History methods must remain untouched
  assert.equal(h.history.pushState, h.origPushState);
  assert.equal(h.history.replaceState, h.origReplaceState);

  // beforeunload must NOT fire unload listeners
  h.window.dispatch("beforeunload");
  assert.equal(unloadCount, 0);

  // pagehide MUST fire unload listeners once
  h.window.dispatch("pagehide");
  assert.equal(unloadCount, 1);
  h.window.dispatch("pagehide");
  assert.equal(unloadCount, 1);

  h.PageLifecycle.teardown();
  assert.equal(h.PageLifecycle.isTornDown, true);
});

test("ModelSelector: filters out Auto and disabled items and respects pickPosition", () => {
  const h = createEnterpriseHarness();
  const menu = createMockElement("MD-MENU");
  menu.appendChild(createMockElement("MD-MENU-ITEM", { textContent: "Auto - We choose the best fit" }));
  menu.appendChild(createMockElement("MD-MENU-ITEM", { textContent: "Gemini 4 Argon", attrs: { disabled: "" } }));
  menu.appendChild(createMockElement("MD-MENU-ITEM", { textContent: "Gemini 3.8 Flash" }));
  menu.appendChild(createMockElement("MD-MENU-ITEM", { textContent: "Gemini 2.5 Pro" }));

  const firstSelector = new h.ModelSelector("first");
  const lastSelector = new h.ModelSelector("last");

  assert.equal(firstSelector.findTargetMenuItem(menu)?.textContent, "Gemini 3.8 Flash");
  assert.equal(lastSelector.findTargetMenuItem(menu)?.textContent, "Gemini 2.5 Pro");
});

test("TempChatController: keeps heartbeat alive when viewing a saved history chat while tab has temp CIDs", () => {
  const h = createEnterpriseHarness({ pathname: "/r/session/saved-history-1" });
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  store.addTabCid("temp-cid-1");
  // Backdate lastPing to verify sync() refreshes it even while on a non-temp chat
  const tabId = store.getTabId();
  const sessions = store.getStoredSessions();
  sessions[tabId].lastPing = 1000;
  store.saveStoredSessions(sessions);

  assert.equal(ctrl.isCurrentChatTemp(), false);
  ctrl.sync();

  const updated = store.getStoredSessions()[tabId];
  assert.ok(updated.lastPing > 1000, "Heartbeat must refresh while tab owns temp CIDs");
  assert.equal(updated.closed, false);

  ctrl.destroy();
});

test("SessionStore: reload grace period prevents premature cleanup on pagehide", () => {
  const sharedLocal = createStorage();
  const hA = createEnterpriseHarness({ localStorageRef: sharedLocal, sessionStorageRef: createStorage() });
  const hB = createEnterpriseHarness({ localStorageRef: sharedLocal, sessionStorageRef: createStorage() });

  const storeA = new hA.SessionStore({ sessionStorageRef: hA.sessionStorage, localStorageRef: sharedLocal });
  const storeB = new hB.SessionStore({ sessionStorageRef: hB.sessionStorage, localStorageRef: sharedLocal });

  storeA.addTabCid("temp-cid-reload");
  const t0 = 100_000;
  storeA.markTabClosed(t0);

  // 2 seconds later (typical reload window): Tab B must NOT treat Tab A as dead
  assert.equal(storeB.getDeadSessions(t0 + 2000).length, 0);

  // 6 seconds later (actual close, past 5s grace): Tab B treats Tab A as dead
  const dead = storeB.getDeadSessions(t0 + 6000);
  assert.equal(dead.length, 1);
  assert.equal(dead[0][0], storeA.getTabId());
});

test("TempChatController.checkPendingCleanups: preserves newer localStorage writes from other tabs during async deletion", async () => {
  const sharedLocal = createStorage();
  const h = createEnterpriseHarness({ localStorageRef: sharedLocal });
  h.chrome.runtime.id = "test-ext";
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: sharedLocal });
  const ctrl = new h.TempChatController(selector, store);

  // Add a visible "New chat" button so checkPendingCleanups proceeds
  const newChatBtn = createMockElement("BUTTON", { textContent: "New chat" });
  h.document.body.appendChild(newChatBtn);

  // Seed one dead tab to clean up
  store.saveStoredSessions({
    tab_dead: { cids: ["cid-dead-1"], lastPing: 1000, closed: true }
  });

  // Simulate another tab writing to localStorage while deleteConversation is awaiting
  ctrl.deleteConversation = async () => {
    const current = store.getStoredSessions();
    current.tab_other_live = { cids: ["cid-live-1"], lastPing: Date.now(), closed: false };
    store.saveStoredSessions(current);
    return true;
  };

  await ctrl.checkPendingCleanups();

  const finalSessions = store.getStoredSessions();
  assert.equal(finalSessions.tab_dead, undefined, "Dead tab session should be removed");
  assert.deepEqual(Array.from(finalSessions.tab_other_live?.cids || []), ["cid-live-1"], "Concurrent tab write must be preserved");

  ctrl.destroy();
});

test("TempChatController.endAndCleanupTabChats: retains CIDs whose deletion failed", async () => {
  const h = createEnterpriseHarness();
  h.chrome.runtime.id = "test-ext";
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  store.setTempModeEnabled(true);
  store.addTabCid("cid-ok");
  store.addTabCid("cid-fail");

  ctrl.deleteConversation = async (cid) => cid === "cid-ok";

  await ctrl.endAndCleanupTabChats();

  assert.equal(store.isTempModeEnabled(), false);
  assert.deepEqual(Array.from(store.getTabCids()), ["cid-fail"], "Failed CID must remain tracked for retry");

  ctrl.destroy();
});

test("TempChatController.deleteConversation: defers deletion when sidebar is collapsed", async () => {
  const h = createEnterpriseHarness();
  h.chrome.runtime.id = "test-ext";
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  const navPanel = createMockElement("DIV", { className: "nav-panel collapsed", offsetWidth: 40 });
  const newChatBtn = createMockElement("BUTTON", { textContent: "New chat", offsetWidth: 32 });
  navPanel.appendChild(newChatBtn);
  h.document.body.appendChild(navPanel);

  const result = await ctrl.deleteConversation("cid-hidden");
  assert.equal(result, false, "Collapsed sidebar must not mark missing conversation as deleted");

  ctrl.destroy();
});

test("TempChatController.findNewChatButton: matches text fallback without aria-label", () => {
  const h = createEnterpriseHarness();
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  const btn = createMockElement("BUTTON", { id: "new-chat-text-only", textContent: "add New chat" });
  h.document.body.appendChild(btn);

  assert.equal(ctrl.findNewChatButton()?.id, "new-chat-text-only");

  ctrl.destroy();
});

test("TempChatController.syncUI: skips full-document banner and badge scans when idle", () => {
  const h = createEnterpriseHarness();
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  // Add cached anchor buttons so syncChatBarButton and syncSidebarButton reuse caches
  const bar = createMockElement("DIV");
  const modelBtn = createMockElement("BUTTON", { id: "model-selector-menu-anchor", textContent: "Gemini 4 Argon" });
  bar.appendChild(modelBtn);
  const nav = createMockElement("DIV");
  const newChatBtn = createMockElement("BUTTON", { textContent: "New chat" });
  nav.appendChild(newChatBtn);
  h.document.body.appendChild(bar);
  h.document.body.appendChild(nav);

  // First sync populates caches
  ctrl.syncUI();

  let findCalls = 0;
  const origFind = h.DomAdapter.find;
  h.DomAdapter.find = (...args) => {
    findCalls += 1;
    return origFind.apply(h.DomAdapter, args);
  };

  // Second idle sync must do zero Shadow DOM walks
  ctrl.syncUI();
  assert.equal(findCalls, 0, "Idle syncUI should perform zero DomAdapter.find scans");

  ctrl.destroy();
});

test("TempChatController.onLocationChange: records new temp chats and ignores sidebar history clicks", () => {
  const h = createEnterpriseHarness({ pathname: "/home" });
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  store.setTempModeEnabled(true);

  // Navigate from /home to a brand new session -> recorded as temp
  h.window.location.pathname = "/r/session/new-temp-123";
  ctrl.onLocationChange();
  assert.deepEqual(Array.from(store.getTabCids()), ["new-temp-123"]);

  // Simulate user clicking a saved history chat in sidebar -> must NOT be recorded as temp
  ctrl.lastClickedSidebarCid = "saved-hist-456";
  h.window.location.pathname = "/r/session/saved-hist-456";
  ctrl.onLocationChange();
  assert.deepEqual(Array.from(store.getTabCids()), ["new-temp-123"]);

  ctrl.destroy();
});

test("DomAdapter.closestAcrossShadow: walks out of open ShadowRoot to host ancestor", () => {
  const h = createEnterpriseHarness();
  const outer = createMockElement("FORM", { id: "outer-form" });
  const host = createMockElement("UCS-CHAT-BAR");
  const shadow = host.attachShadow();
  const innerBtn = createMockElement("BUTTON", { id: "inner-btn" });
  shadow.appendChild(innerBtn);
  outer.appendChild(host);
  h.document.body.appendChild(outer);

  const found = h.DomAdapter.closestAcrossShadow(innerBtn, (el) => el.tagName === "FORM");
  assert.equal(found?.id, "outer-form");
});

test("ModelSelector.sync: switches from Auto to target model via DomAdapter.waitFor", async () => {
  const h = createEnterpriseHarness();
  h.chrome.runtime.id = "test-ext";

  const wrapper = createMockElement("DIV");
  const autoBtn = createMockElement("BUTTON", {
    id: "model-selector-menu-anchor",
    textContent: "Auto expand_more"
  });
  const menu = createMockElement("MD-MENU", { className: "model-selector-menu" });
  menu.open = false;
  menu.show = () => {
    menu.open = true;
  };
  menu.close = () => {
    menu.open = false;
  };
  const autoItem = createMockElement("MD-MENU-ITEM", { textContent: "Auto" });
  const flagshipItem = createMockElement("MD-MENU-ITEM", { textContent: "Gemini 4 Argon" });
  flagshipItem.onclick = () => {
    autoBtn.textContent = "Gemini 4 Argon expand_more";
  };
  menu.appendChild(autoItem);
  menu.appendChild(flagshipItem);
  wrapper.appendChild(autoBtn);
  wrapper.appendChild(menu);
  h.document.body.appendChild(wrapper);

  const selector = new h.ModelSelector("first");
  await selector.sync();

  assert.equal(selector.lastReportedModel, "Gemini 4 Argon");
  assert.equal(selector.isSwitching, false);
});

test("TempChatController.toggleSidebarTempChat: toggles ON and reverts back to normal", () => {
  const h = createEnterpriseHarness({ pathname: "/r/session/temp-999" });
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  // Start OFF -> toggle turns ON
  ctrl.toggleSidebarTempChat();
  assert.equal(store.isTempModeEnabled(), true);

  // Add current CID as temp -> second toggle reverts back to normal
  store.addTabCid("temp-999");
  ctrl.toggleSidebarTempChat();
  assert.equal(store.isTempModeEnabled(), false);
  assert.deepEqual(Array.from(store.getTabCids()), []);

  ctrl.destroy();
});

test("TempChatController.deleteConversation: defers deletion when sidebar is expanded but has no visible conversations yet", async () => {
  const h = createEnterpriseHarness();
  h.chrome.runtime.id = "test-ext";
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  // Expanded sidebar with New Chat button, but zero conversation links loaded yet
  const navPanel = createMockElement("DIV", { className: "nav-panel", offsetWidth: 280 });
  const newChatBtn = createMockElement("BUTTON", { textContent: "New chat", offsetWidth: 240 });
  navPanel.appendChild(newChatBtn);
  h.document.body.appendChild(navPanel);

  const result = await ctrl.deleteConversation("cid-still-loading");
  assert.equal(result, false, "Expanded but unloaded sidebar must defer deletion instead of dropping CID");

  ctrl.destroy();
});

test("TempChatController: clicking native New chat switches back to normal chat mode while preserving prior temp CIDs", () => {
  const h = createEnterpriseHarness({ pathname: "/home" });
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  const navPanel = createMockElement("DIV", { className: "nav-panel" });
  const newChatBtn = createMockElement("BUTTON", { id: "native-new-chat", textContent: "New chat" });
  const labelSpan = createMockElement("SPAN", { textContent: "New chat" });
  newChatBtn.appendChild(labelSpan);
  navPanel.appendChild(newChatBtn);
  h.document.body.appendChild(navPanel);

  // Programmatic click via startSidebarTempChat must keep temp mode ON
  newChatBtn.onclick = () => {
    h.document.dispatch("click", { target: labelSpan, isTrusted: false });
  };
  ctrl.startSidebarTempChat();
  assert.equal(store.isTempModeEnabled(), true);

  // Record an existing temp chat from earlier in this tab
  store.addTabCid("temp-prev-1");

  // Real user click on native "New chat" must turn temp mode OFF while keeping prior temp CIDs for cleanup
  h.document.dispatch("click", { target: labelSpan, isTrusted: true });
  assert.equal(store.isTempModeEnabled(), false);
  assert.deepEqual(Array.from(store.getTabCids()), ["temp-prev-1"]);

  ctrl.destroy();
});

test("TempChatController.syncBanner crosses Shadow DOM to place banner above form on custom agent page", () => {
  const h = createEnterpriseHarness();
  const origCreateElement = h.document.createElement.bind(h.document);
  h.document.createElement = (tag) => {
    const el = origCreateElement(tag);
    el.addEventListener = () => {};
    el.remove = () => {};
    const origQuerySelector = el.querySelector.bind(el);
    el.querySelector = (sel) => {
      if (sel === "#gemini-temp-chat-end-btn") return { addEventListener() {} };
      return origQuerySelector(sel);
    };
    return el;
  };
  const selector = new h.ModelSelector("first");
  const store = new h.SessionStore({ sessionStorageRef: h.sessionStorage, localStorageRef: h.localStorage });
  const ctrl = new h.TempChatController(selector, store);

  // Build custom agent Shadow DOM tree (no model-selector button):
  // UCS-SEARCH-BAR -> #shadow -> DIV.main -> FORM.omnibar -> UCS-PROSEMIRROR-EDITOR -> #shadow -> DIV.editor-resize-container -> DIV -> DIV.ProseMirror[contenteditable="true"]
  const searchBar = createMockElement("UCS-SEARCH-BAR");
  const searchBarShadow = searchBar.attachShadow();
  const mainDiv = createMockElement("DIV", { className: "main chat-mode omnibar is-empty" });
  searchBarShadow.appendChild(mainDiv);
  mainDiv.parentElement = null; // Real ShadowRoot direct child has parentElement === null

  const form = createMockElement("FORM", { className: "omnibar" });
  let insertedPosition = null;
  let insertedBanner = null;
  form.insertAdjacentElement = (pos, el) => {
    insertedPosition = pos;
    insertedBanner = el;
    const idx = mainDiv.children.indexOf(form);
    if (pos === "beforebegin" && idx >= 0) {
      el.parentNode = mainDiv;
      el.parentElement = mainDiv;
      mainDiv.children.splice(idx, 0, el);
    }
    return el;
  };
  mainDiv.appendChild(form);

  const editorHost = createMockElement("UCS-PROSEMIRROR-EDITOR", { id: "agent-search-prosemirror-editor" });
  form.appendChild(editorHost);
  const editorShadow = editorHost.attachShadow();
  const resizeContainer = createMockElement("DIV", { className: "editor-resize-container" });
  editorShadow.appendChild(resizeContainer);
  resizeContainer.parentElement = null; // Real ShadowRoot direct child has parentElement === null

  const innerWrap = createMockElement("DIV");
  resizeContainer.appendChild(innerWrap);
  const proseMirror = createMockElement("DIV", {
    className: "ProseMirror",
    attrs: { contenteditable: "true" }
  });
  proseMirror.closest = () => null; // Native closest() stops at ShadowRoot boundary
  innerWrap.appendChild(proseMirror);

  h.document.body.appendChild(searchBar);
  store.setTempModeEnabled(true);

  ctrl.syncBanner();

  assert.equal(insertedPosition, "beforebegin", "Banner inserted before the form");
  assert.equal(insertedBanner?.id, "gemini-temp-chat-banner", "Temp chat banner created");
  assert.equal(mainDiv.children[0], insertedBanner, "Banner is sibling before FORM inside DIV.main");
  assert.equal(mainDiv.children[1], form, "FORM remains right after banner");
  assert.equal(innerWrap.children.length, 1, "No banner injected inside ProseMirror shadow container");

  ctrl.destroy();
});
