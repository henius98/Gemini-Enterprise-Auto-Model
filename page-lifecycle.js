(() => {
  "use strict";

  /**
   * Observer module encapsulating page mutations, history events, and timing triggers.
   */
  class PageLifecycle {
    constructor() {
      this.stateChangeListeners = [];
      this.unloadListeners = [];
      this.teardownListeners = [];
      this.cleanupFns = [];
      this.isStarted = false;
      this.isTornDown = false;
      this.debounceTimer = null;
      this.pollTimer = null;
      this.observer = null;
    }

    /**
     * Checks if extension context is still valid.
     */
    isContextValid() {
      if (this.isTornDown) return false;
      try {
        return !!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
      } catch (err) {
        return false;
      }
    }

    /**
     * Checks whether an error indicates extension context invalidation.
     */
    isContextInvalidError(err) {
      return (
        !this.isContextValid() ||
        (!!err && /extension context invalidated/i.test(err?.message || String(err)))
      );
    }

    /**
     * Stops observers and intervals when extension context invalidates.
     */
    teardown() {
      if (this.isTornDown) return;
      this.isTornDown = true;
      if (this.observer) {
        this.observer.disconnect();
        this.observer = null;
      }
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      for (const cleanup of this.cleanupFns) {
        try {
          cleanup();
        } catch {}
      }
      this.cleanupFns = [];
      for (const handler of this.teardownListeners) {
        try {
          handler();
        } catch {}
      }
      this.teardownListeners = [];
      this.stateChangeListeners = [];
      this.unloadListeners = [];
    }

    /**
     * Registers a callback for extension context invalidation and cleanup.
     */
    onTeardown(handler) {
      if (typeof handler === "function") {
        this.teardownListeners.push(handler);
      }
    }

    /**
     * Registers a callback for page mutations and SPA navigation state changes.
     */
    onStateChange(handler) {
      if (typeof handler === "function") {
        this.stateChangeListeners.push(handler);
      }
    }

    /**
     * Registers a callback for page unload and teardown events.
     */
    onUnload(handler) {
      if (typeof handler === "function") {
        this.unloadListeners.push(handler);
      }
    }

    notifyStateChange() {
      if (this.isTornDown) return;
      if (!this.isContextValid()) {
        this.teardown();
        return;
      }
      for (const listener of this.stateChangeListeners) {
        try {
          listener();
        } catch (err) {
          if (this.isContextInvalidError(err)) {
            this.teardown();
            return;
          }
          console.error("[PageLifecycle] Error in state change listener:", err);
        }
      }
    }

    notifyUnload() {
      if (this.isUnloaded || this.isTornDown) return;
      this.isUnloaded = true;
      if (!this.isContextValid()) {
        this.teardown();
        return;
      }
      for (const listener of this.unloadListeners) {
        try {
          listener();
        } catch (err) {
          if (this.isContextInvalidError(err)) {
            this.teardown();
            return;
          }
          console.error("[PageLifecycle] Error in unload listener:", err);
        }
      }
    }

    start() {
      if (this.isStarted || this.isTornDown) return;
      this.isStarted = true;

      const emitDebounced = () => {
        if (this.isTornDown) return;
        clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => this.notifyStateChange(), 250);
      };

      // Debounced observer to handle page load and "New Chat" navigation
      this.observer = new MutationObserver(() => emitDebounced());

      if (document.body) {
        this.observer.observe(document.body, { childList: true, subtree: true });
      } else {
        const onDomLoaded = () => {
          if (document.body && this.observer && !this.isTornDown) {
            this.observer.observe(document.body, { childList: true, subtree: true });
          }
        };
        document.addEventListener("DOMContentLoaded", onDomLoaded, { once: true });
      }

      // Continuous polling to handle async component mounting inside Shadow DOM
      this.pollTimer = setInterval(() => this.notifyStateChange(), 800);

      const addWindowListener = (type, handler) => {
        window.addEventListener(type, handler);
        this.cleanupFns.push(() => window.removeEventListener(type, handler));
      };

      // Hook SPA navigation and history state changes
      const onNavStateChange = () => {
        if (this.isTornDown) return;
        setTimeout(() => this.notifyStateChange(), 300);
      };

      addWindowListener("popstate", onNavStateChange);
      addWindowListener("hashchange", onNavStateChange);

      const onPageUnload = () => this.notifyUnload();
      addWindowListener("pagehide", onPageUnload);

      // Initial switch attempt on load
      setTimeout(() => this.notifyStateChange(), 300);
    }
  }

  // Catch unhandled extension context invalidation errors to suppress console spam
  window.addEventListener("error", (event) => {
    if (event.error && /extension context invalidated/i.test(event.error?.message || String(event.error))) {
      event.preventDefault?.();
      window.PageLifecycle?.teardown();
    }
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (event.reason && /extension context invalidated/i.test(event.reason?.message || String(event.reason))) {
      event.preventDefault?.();
      window.PageLifecycle?.teardown();
    }
  });

  window.PageLifecycle = new PageLifecycle();
})();
