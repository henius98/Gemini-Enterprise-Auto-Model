(() => {
  "use strict";

  let cachedStyleUrl = null;
  try {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id && typeof chrome.runtime.getURL === "function") {
      cachedStyleUrl = chrome.runtime.getURL("styles.css");
    }
  } catch {}

  function isVisible(el) {
    if (!el) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility();
    const rect = el.getBoundingClientRect?.();
    return !!(rect && (rect.width > 0 || rect.height > 0));
  }

  /**
   * Recursively searches through standard DOM and open Shadow DOM roots.
   */
  function findInShadowDom(predicate, root = document.body, { all = false } = {}, results = []) {
    if (!root) return all ? results : null;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode(); // Start at the first actual Element, skipping the root/ShadowRoot

    while (node) {
      if (predicate(node)) {
        if (!all) return node;
        results.push(node);
      }
      if (node.shadowRoot) {
        const sub = findInShadowDom(predicate, node.shadowRoot, { all }, results);
        if (!all && sub) return sub;
      }
      node = walker.nextNode();
    }
    return all ? results : null;
  }

  /**
   * Deep DOM Adapter module.
   * Hides recursive tree walking, shadow boundaries, visibility checks, and retry polling.
   */
  class DomAdapter {
    /**
     * Finds elements matching predicate across standard and open shadow DOM roots.
     */
    static find(predicate, root = document.body, { all = false, visibleOnly = true } = {}) {
      const wrappedPredicate = (node) => {
        if (!predicate(node)) return false;
        return visibleOnly ? isVisible(node) : true;
      };

      return findInShadowDom(wrappedPredicate, root, { all });
    }

    /**
     * Walks up ancestor elements across Shadow DOM boundaries until predicate matches.
     */
    static closestAcrossShadow(startNode, predicate) {
      let cur = startNode;
      while (cur && cur !== document.body && cur !== document) {
        if (predicate(cur)) return cur;
        cur = cur.parentElement || (cur.getRootNode?.()?.host || null);
      }
      return null;
    }

    /**
     * Activates an element safely, handling shadowRoot inner buttons and menus.
     */
    static click(el) {
      if (!el) return;
      el.focus?.();

      // Direct activation and temporary ripple disabling avoid invalid scale(Infinity) keyframes from Material Web ripple calculations
      const ripple = el.shadowRoot?.querySelector("md-ripple");
      const wasDisabled = ripple?.disabled;
      if (ripple && !wasDisabled) {
        ripple.disabled = true;
      }

      try {
        const inner = el.shadowRoot?.querySelector(
          "button, [role='menuitem'], #item"
        );
        if (inner && inner !== el) {
          inner.click();
        } else {
          el.click();
        }
      } finally {
        if (ripple && !wasDisabled) {
          setTimeout(() => {
            try {
              ripple.disabled = false;
            } catch {}
          }, 100);
        }
      }
    }

    /**
     * Opens a Lit menu or activates its anchor.
     */
    // Open model menu: prefer direct md-menu.show() if attached/present, else triggerClick
    static openMenu(menu, anchorBtn) {
      if (menu) {
        if (typeof menu.show === "function") {
          menu.show();
          return;
        }
        menu.open = true;
        return;
      }
      this.click(anchorBtn);
    }

    /**
     * Closes a Lit menu if it is open.
     */
    static closeMenu(menu) {
      if (!menu || menu.open === false) return;
      if (typeof menu.close === "function") {
        menu.close();
      } else {
        menu.open = false;
      }
    }

    /**
     * Waits for an element to appear via polling.
     */
    static waitFor(predicate, timeout = 1200, interval = 50) {
      return new Promise((resolve) => {
        const initial = predicate();
        if (initial) return resolve(initial);

        const startTime = Date.now();
        const timer = setInterval(() => {
          if (window.PageLifecycle && !window.PageLifecycle.isContextValid()) {
            clearInterval(timer);
            resolve(null);
            return;
          }
          const match = predicate();
          if (match) {
            clearInterval(timer);
            resolve(match);
          } else if (Date.now() - startTime >= timeout) {
            clearInterval(timer);
            resolve(null);
          }
        }, interval);
      });
    }

    /**
     * Attaches stylesheet link to document head or shadow root.
     */
    static ensureStyles(root = document.head) {
      if (!root) return;
      const target = root === document ? (document.head || document.body) : root;
      if (!target || target.querySelector?.("#gemini-temp-chat-styles")) return;

      if (!cachedStyleUrl) {
        try {
          if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id && typeof chrome.runtime.getURL === "function") {
            cachedStyleUrl = chrome.runtime.getURL("styles.css");
          }
        } catch {
          return;
        }
      }

      if (cachedStyleUrl) {
        const link = document.createElement("link");
        link.id = "gemini-temp-chat-styles";
        link.rel = "stylesheet";
        link.href = cachedStyleUrl;
        target.appendChild(link);
      }
    }
  }

  window.DomAdapter = DomAdapter;
})();
