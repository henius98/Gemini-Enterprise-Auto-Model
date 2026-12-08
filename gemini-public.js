(() => {
  "use strict";

  if (window.top !== window) return;

  const STICKY_STORAGE_KEY = "gemini_public_sticky_temp_chat_v1";
  const AUTO_CLICK_COOLDOWN_MS = 500;
  const NEW_CHAT_PATH_RE = /^(\/u\/\d+)?(\/app)?\/?$/;
  const TURN_ON_RE = /^turn on temporary chat$/i;
  const TURN_OFF_RE = /^turn off temporary chat$/i;
  const BUTTON_SELECTOR = 'button, [role="button"]';
  const BUTTON_STATE = Object.freeze({ ON: "on", OFF: "off" });

  function isVisible(el) {
    if (!el) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility();
    const rect = el.getBoundingClientRect?.();
    return !!(rect && (rect.width > 0 || rect.height > 0));
  }

  function isDisabled(el) {
    return (
      !el ||
      el.disabled === true ||
      el.hasAttribute?.("disabled") ||
      el.getAttribute?.("aria-disabled") === "true"
    );
  }

  /**
   * Tab-scoped sticky Temporary Chat controller for public gemini.google.com.
   * Hooks the native Temporary Chat button so every new chat in the tab stays temporary
   * until the user turns Temporary Chat off or closes the tab.
   */
  class PublicTempChatController {
    constructor({ storage = window.sessionStorage, lifecycle = window.PageLifecycle } = {}) {
      this.storage = storage;
      this.lifecycle = lifecycle;
      this.isAutoClicking = false;
      this.lastAutoClickAt = 0;
      this.boundOnClick = (e) => this.handleUserActivation(e);
      this.boundOnKeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          this.handleUserActivation(e);
        }
      };
    }

    isSticky() {
      try {
        return this.storage?.getItem(STICKY_STORAGE_KEY) === "1";
      } catch {
        return false;
      }
    }

    setSticky(enabled) {
      try {
        if (enabled) {
          this.storage?.setItem(STICKY_STORAGE_KEY, "1");
        } else {
          this.storage?.removeItem(STICKY_STORAGE_KEY);
        }
      } catch {}
    }

    isNewChatPage(pathname = window.location.pathname) {
      return NEW_CHAT_PATH_RE.test(pathname || "");
    }

    getButtonState(el) {
      if (!el || typeof el.getAttribute !== "function") return null;
      const label = (el.getAttribute("aria-label") || "").trim();
      if (TURN_ON_RE.test(label)) return BUTTON_STATE.OFF;
      if (TURN_OFF_RE.test(label)) return BUTTON_STATE.ON;
      return null;
    }

    findTempChatButton() {
      const candidates = document.querySelectorAll(BUTTON_SELECTOR);
      for (const el of candidates) {
        if (isDisabled(el) || !isVisible(el)) continue;
        if (this.getButtonState(el) !== null) {
          return el;
        }
      }
      return null;
    }

    handleUserActivation(event) {
      if (!event || this.isAutoClicking || event.isTrusted === false) return;
      const target = event.target;
      if (!target || typeof target.closest !== "function") return;

      const btn = target.closest(BUTTON_SELECTOR);
      if (!btn || isDisabled(btn)) return;

      const state = this.getButtonState(btn);
      if (state === BUTTON_STATE.OFF) {
        // User clicked "Turn on temporary chat" -> enable sticky mode for this tab
        this.setSticky(true);
        console.debug("[Gemini Public Temp Chat] Sticky mode enabled for this tab.");
      } else if (state === BUTTON_STATE.ON) {
        // User clicked "Turn off temporary chat" -> disable sticky mode for this tab
        this.setSticky(false);
        console.debug("[Gemini Public Temp Chat] Sticky mode disabled for this tab.");
      }
    }

    sync() {
      if (!this.isSticky()) return;
      if (!this.isNewChatPage()) return;

      const now = Date.now();
      if (now - this.lastAutoClickAt < AUTO_CLICK_COOLDOWN_MS) return;

      const btn = this.findTempChatButton();
      if (!btn || this.getButtonState(btn) !== BUTTON_STATE.OFF) return;

      this.isAutoClicking = true;
      this.lastAutoClickAt = now;
      try {
        btn.click();
        console.debug("[Gemini Public Temp Chat] Auto-enabled Temporary Chat on new chat.");
      } finally {
        this.isAutoClicking = false;
      }
    }

    start() {
      document.addEventListener("click", this.boundOnClick, true);
      document.addEventListener("keydown", this.boundOnKeydown, true);

      if (this.lifecycle) {
        this.lifecycle.onStateChange(() => this.sync());
        this.lifecycle.onTeardown(() => this.teardown());
        this.lifecycle.start();
      }
    }

    teardown() {
      document.removeEventListener("click", this.boundOnClick, true);
      document.removeEventListener("keydown", this.boundOnKeydown, true);
    }
  }

  window.PublicTempChatController = PublicTempChatController;

  // Auto-start when running as a real content script
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id) {
    const controller = new PublicTempChatController();
    controller.start();
  }
})();
