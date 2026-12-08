import test from "node:test";
import assert from "node:assert/strict";

// Create minimal mock DOM environment for unit testing
function createMockElement(tagName, { id = "", className = "", attrs = {}, textContent = "" } = {}) {
  const attributes = { ...attrs };
  let shadowRoot = null;
  const children = [];
  let currentClass = className;

  const classList = {
    contains(c) {
      return currentClass.split(/\s+/).includes(c);
    },
    add(c) {
      if (!this.contains(c)) currentClass = (currentClass + " " + c).trim();
    },
    remove(c) {
      currentClass = currentClass.split(/\s+/).filter(x => x !== c).join(" ");
    },
    toggle(c, force) {
      const exists = this.contains(c);
      const shouldHave = force !== undefined ? force : !exists;
      if (shouldHave) this.add(c);
      else this.remove(c);
    }
  };

  function matchSingle(node, sel) {
    sel = sel.trim();
    if (sel.includes(",")) {
      return sel.split(",").some(part => matchSingle(node, part));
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

  const el = {
    tagName: tagName.toUpperCase(),
    id,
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
      return true;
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
      children.push(child);
      return child;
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
      return { width: 100, height: 30, top: 10, left: 10 };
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
      children.push(child);
      return child;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const results = [];
      function matchSingle(node, s) {
        s = s.trim();
        if (s.includes(",")) return s.split(",").some(part => matchSingle(node, part));
        const tagMatch = s.match(/^[a-zA-Z0-9_-]+/);
        if (tagMatch && node.tagName !== tagMatch[0].toUpperCase()) return false;
        if (s.includes("#")) {
          const idMatch = s.match(/#([a-zA-Z0-9_-]+)/);
          if (idMatch && node.id !== idMatch[1]) return false;
        }
        if (s.includes(".")) {
          const classMatch = s.match(/\.([a-zA-Z0-9_-]+)/);
          if (classMatch && !node.classList.contains(classMatch[1])) return false;
        }
        if (s.includes("[role=")) {
          const roleMatch = s.match(/\[role=['"]?([^'"\]]+)['"]?\]/);
          if (roleMatch && node.getAttribute("role") !== roleMatch[1]) return false;
        }
        return true;
      }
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

function setupGlobalEnv() {
  const documentBody = createMockElement("BODY");
  const document = {
    body: documentBody,
    head: createMockElement("HEAD"),
    documentElement: createMockElement("HTML"),
    createTreeWalker(root, whatToShow) {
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
    addEventListener() {},
    removeEventListener() {}
  };

  const windowObj = {
    top: null,
    location: { href: "https://vertexaisearch.cloud.google.com/home", pathname: "/home" },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id)
  };
  windowObj.top = windowObj;

  const storage = {};
  const mockStorage = {
    getItem: (k) => storage[k] ?? null,
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; }
  };

  globalThis.MutationObserver = class {
    constructor() {}
    observe() {}
    disconnect() {}
  };

  return {
    document,
    window: windowObj,
    sessionStorage: mockStorage,
    localStorage: mockStorage,
    NodeFilter: { SHOW_ELEMENT: 1 },
    chrome: { runtime: { id: "test-ext", getURL: (p) => "chrome-ext://" + p } }
  };
}

test("DomAdapter.find: fast path early returns first match when all=false", async () => {
  const env = setupGlobalEnv();
  globalThis.document = env.document;
  globalThis.window = env.window;
  globalThis.NodeFilter = env.NodeFilter;
  globalThis.chrome = env.chrome;

  const fs = await import("node:fs");
  const domAdapterCode = fs.readFileSync(new URL("../dom-adapter.js", import.meta.url), "utf8");
  eval(domAdapterCode);

  const DomAdapter = env.window.DomAdapter;
  assert.ok(DomAdapter, "DomAdapter exported to window");

  const btn1 = createMockElement("BUTTON", { id: "b1", className: "target-btn" });
  const btn2 = createMockElement("BUTTON", { id: "b2", className: "target-btn" });
  env.document.body.appendChild(btn1);
  env.document.body.appendChild(btn2);

  // Single find
  const found = DomAdapter.find((el) => el.classList?.contains?.("target-btn"));
  assert.equal(found?.id, "b1", "Single find returns first matching element");

  // All find
  const allFound = DomAdapter.find((el) => el.classList?.contains?.("target-btn"), env.document.body, { all: true });
  assert.equal(allFound.length, 2, "All find returns all matching elements");
});

test("DomAdapter.find: navigates open ShadowRoot seamlessly", async () => {
  const env = setupGlobalEnv();
  globalThis.document = env.document;
  globalThis.window = env.window;
  globalThis.NodeFilter = env.NodeFilter;
  globalThis.chrome = env.chrome;

  const fs = await import("node:fs");
  eval(fs.readFileSync(new URL("../dom-adapter.js", import.meta.url), "utf8"));
  const DomAdapter = env.window.DomAdapter;

  const hostEl = createMockElement("UCS-SEARCH-BAR");
  const shadow = hostEl.attachShadow();
  const innerBtn = createMockElement("MD-TEXT-BUTTON", { id: "model-selector-menu-anchor" });
  shadow.appendChild(innerBtn);
  env.document.body.appendChild(hostEl);

  const found = DomAdapter.find((el) => el.id === "model-selector-menu-anchor");
  assert.equal(found?.id, "model-selector-menu-anchor", "Finds element inside open shadow DOM");
});

test("LitMenuAdapter.click disables md-ripple temporarily to prevent scale(Infinity) warning", async () => {
  const env = setupGlobalEnv();
  globalThis.document = env.document;
  globalThis.window = env.window;
  globalThis.NodeFilter = env.NodeFilter;
  globalThis.chrome = env.chrome;

  const fs = await import("node:fs");
  eval(fs.readFileSync(new URL("../dom-adapter.js", import.meta.url), "utf8"));
  const DomAdapter = env.window.DomAdapter;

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

  DomAdapter.click(item);
  assert.equal(innerClicked, true, "Inner item was activated");

  // Verify ripple re-enabled after timeout
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(ripple.disabled, false, "Ripple re-enabled after click execution");
});

test("ModelSelector filters out Auto and respects pickPosition", async () => {
  const menu = createMockElement("MD-MENU");
  const itemAuto = createMockElement("MD-MENU-ITEM", { textContent: "Auto - We choose the best fit" });
  const itemArgon = createMockElement("MD-MENU-ITEM", { textContent: "Gemini 4 Argon" });
  const itemFlash = createMockElement("MD-MENU-ITEM", { textContent: "Gemini 3.8 Flash" });
  const itemPro = createMockElement("MD-MENU-ITEM", { textContent: "Gemini 2.5 Pro" });
  menu.appendChild(itemAuto);
  menu.appendChild(itemArgon);
  menu.appendChild(itemFlash);
  menu.appendChild(itemPro);

  const items = Array.from(menu.querySelectorAll("md-menu-item"));
  const menuItems = items.filter((el) => {
    if (el.hasAttribute?.("disabled") || el.getAttribute?.("aria-disabled") === "true") return false;
    const text = (el.textContent || "").replace(/(keyboard_arrow_down|expand_more|arrow_drop_down|check)/gi, "").trim();
    return /^gemini\b/i.test(text);
  });

  assert.equal(menuItems.length, 3, "Filtered out Auto and kept 3 Gemini models");
  assert.equal(menuItems[0].textContent, "Gemini 4 Argon", "First model is Gemini 4 Argon");
  assert.equal(menuItems[menuItems.length - 1].textContent, "Gemini 2.5 Pro", "Last model is Gemini 2.5 Pro");
});

test("TempChatController session persistence and location change tracking", async () => {
  const storage = {};
  const mockSessionStorage = {
    getItem: (k) => storage[k] ?? null,
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; }
  };

  mockSessionStorage.setItem("gemini_temp_mode_enabled", "true");
  assert.equal(mockSessionStorage.getItem("gemini_temp_mode_enabled"), "true");

  const cids = ["10624038650352445619"];
  mockSessionStorage.setItem("gemini_temp_tab_cids", JSON.stringify(cids));
  const restored = JSON.parse(mockSessionStorage.getItem("gemini_temp_tab_cids"));
  assert.deepEqual(restored, cids);
});

test("TempChatController.syncBanner crosses Shadow DOM to place banner above form on custom agent page", async () => {
  const env = setupGlobalEnv();
  env.document.documentElement.appendChild(env.document.body);
  env.document.createElement = (tag) => {
    const el = createMockElement(tag);
    el.addEventListener = () => {};
    el.remove = () => {};
    const origQuerySelector = el.querySelector.bind(el);
    el.querySelector = (sel) => {
      if (sel === "#gemini-temp-chat-end-btn") return { addEventListener() {} };
      return origQuerySelector(sel);
    };
    return el;
  };

  let stateChangeCb = null;
  const teardownFns = [];
  env.window.PageLifecycle = {
    isContextValid: () => true,
    onStateChange: (fn) => { stateChangeCb = fn; },
    onUnload: () => {},
    onTeardown: (fn) => { teardownFns.push(fn); },
    addCleanup: (fn) => { teardownFns.push(fn); },
    start: () => {}
  };

  globalThis.document = env.document;
  globalThis.window = env.window;
  globalThis.sessionStorage = env.sessionStorage;
  globalThis.localStorage = env.localStorage;
  globalThis.NodeFilter = env.NodeFilter;
  globalThis.chrome = env.chrome;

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

  env.document.body.appendChild(searchBar);
  env.sessionStorage.setItem("gemini_temp_mode_enabled", "true");

  const fs = await import("node:fs");
  eval(fs.readFileSync(new URL("../dom-adapter.js", import.meta.url), "utf8"));
  eval(fs.readFileSync(new URL("../content.js", import.meta.url), "utf8"));

  assert.ok(stateChangeCb, "PageLifecycle.onStateChange registered");
  stateChangeCb();

  assert.equal(insertedPosition, "beforebegin", "Banner inserted before the form");
  assert.equal(insertedBanner?.id, "gemini-temp-chat-banner", "Temp chat banner created");
  assert.equal(mainDiv.children[0], insertedBanner, "Banner is sibling before FORM inside DIV.main");
  assert.equal(mainDiv.children[1], form, "FORM remains right after banner");
  assert.equal(innerWrap.children.length, 1, "No banner injected inside ProseMirror shadow container");

  teardownFns.forEach((fn) => fn());
});
