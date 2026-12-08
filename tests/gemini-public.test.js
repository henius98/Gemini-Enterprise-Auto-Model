import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createStorage } from "./helpers.js";

function createHarness(initialPathname = "/app") {
  const listeners = new Map();
  const buttons = [];
  const storage = createStorage();

  const document = {
    querySelectorAll() {
      return buttons;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of listeners.get(type) || []) {
        fn(event);
      }
    }
  };

  const windowObj = {
    location: { pathname: initialPathname },
    sessionStorage: storage
  };
  windowObj.top = windowObj;

  const sandbox = {
    window: windowObj,
    document,
    console,
    Date
  };

  const code = fs.readFileSync(
    path.resolve(process.cwd(), "gemini-public.js"),
    "utf8"
  );
  vm.runInNewContext(code, sandbox);

  function addTempButton(initialLabel = "Turn on temporary chat") {
    let label = initialLabel;
    let clicks = 0;
    const btn = {
      disabled: false,
      getAttribute(name) {
        return name === "aria-label" ? label : null;
      },
      setLabel(next) {
        label = next;
      },
      hasAttribute() {
        return false;
      },
      checkVisibility() {
        return true;
      },
      closest() {
        return btn;
      },
      click() {
        clicks += 1;
        // Simulate Gemini toggling the button label on click
        label =
          label === "Turn on temporary chat"
            ? "Turn off temporary chat"
            : "Turn on temporary chat";
        document.dispatch("click", { target: btn, isTrusted: false });
      },
      get clickCount() {
        return clicks;
      }
    };
    buttons.push(btn);
    return btn;
  }

  return {
    window: windowObj,
    document,
    storage,
    addTempButton,
    PublicTempChatController: windowObj.PublicTempChatController
  };
}

test("PublicTempChatController: user click on Turn on enables sticky mode and re-enables on New chat", () => {
  const h = createHarness("/app");
  const btn = h.addTempButton("Turn on temporary chat");
  const controller = new h.PublicTempChatController({ storage: h.storage, lifecycle: null });
  controller.start();

  // User clicks a child icon inside the button
  const childIcon = { closest: () => btn };
  h.document.dispatch("click", { target: childIcon, isTrusted: true });
  assert.equal(controller.isSticky(), true);

  // Simulate Gemini switching to Temporary Chat, then user clicking "New chat" (which resets label)
  btn.setLabel("Turn on temporary chat");
  controller.sync();

  assert.equal(btn.clickCount, 1);
  assert.equal(btn.getAttribute("aria-label"), "Turn off temporary chat");
  assert.equal(controller.isSticky(), true);

  controller.teardown();
});

test("PublicTempChatController: works on multi-account /u/1/app path and ignores saved chat /app/<id>", () => {
  const h = createHarness("/app/abc123saved");
  const btn = h.addTempButton("Turn on temporary chat");
  const controller = new h.PublicTempChatController({ storage: h.storage, lifecycle: null });
  controller.setSticky(true);

  // Saved conversation URL should NOT trigger auto-click
  controller.sync();
  assert.equal(btn.clickCount, 0);

  // Navigating to multi-account new chat URL SHOULD trigger auto-click
  h.window.location.pathname = "/u/1/app";
  controller.sync();
  assert.equal(btn.clickCount, 1);
  assert.equal(btn.getAttribute("aria-label"), "Turn off temporary chat");
});

test("PublicTempChatController: user click on Turn off disables sticky mode", () => {
  const h = createHarness("/app");
  const btn = h.addTempButton("Turn off temporary chat");
  const controller = new h.PublicTempChatController({ storage: h.storage, lifecycle: null });
  controller.setSticky(true);
  controller.start();

  h.document.dispatch("click", { target: btn, isTrusted: true });
  assert.equal(controller.isSticky(), false);

  // After turning off, sync on /app must not re-enable Temporary Chat
  btn.setLabel("Turn on temporary chat");
  controller.sync();
  assert.equal(btn.clickCount, 0);

  controller.teardown();
});

test("PublicTempChatController: untrusted programmatic click does not alter sticky state", () => {
  const h = createHarness("/app");
  const btn = h.addTempButton("Turn on temporary chat");
  const controller = new h.PublicTempChatController({ storage: h.storage, lifecycle: null });
  controller.start();

  h.document.dispatch("click", { target: btn, isTrusted: false });
  assert.equal(controller.isSticky(), false);

  controller.teardown();
});
