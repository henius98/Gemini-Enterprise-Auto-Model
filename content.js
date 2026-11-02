(() => {
  "use strict";

  if (window.top !== window) return;

  console.debug(
    `[Gemini Auto Model] Content script active on: ${window.location.href}`
  );

  // 'first' = Picks the first model right below "Auto" (e.g., "Gemini 4 Argon")
  // 'last'  = Picks the bottom model in the menu (e.g., "Gemini 2.5 Pro")
  const PICK_POSITION = "first";

  function isVisible(el) {
    if (!el) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility();
    const rect = el.getBoundingClientRect?.();
    return !!(rect && (rect.width > 0 || rect.height > 0));
  }

  /**
   * Recursively searches through standard DOM and open Shadow DOM roots.
   */
  function findInShadowDom(predicate, root = document.body, results = []) {
    if (!root) return results;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode(); // Start at the first actual Element, skipping the root/ShadowRoot

    while (node) {
      if (predicate(node)) results.push(node);
      if (node.shadowRoot) findInShadowDom(predicate, node.shadowRoot, results);
      node = walker.nextNode();
    }
    return results;
  }

  /**
   * Adapter module encapsulating Lit Material Web Component DOM interactions.
   */
  const LitMenuAdapter = {
    // Open model menu: prefer direct md-menu.show() if attached/present, else triggerClick
    open(menu, anchorBtn) {
      if (menu) {
        if (typeof menu.show === "function") {
          menu.show();
          return;
        }
        menu.open = true;
        return;
      }
      this.click(anchorBtn);
    },

    close(menu) {
      if (menu) {
        if (typeof menu.close === "function") {
          menu.close();
        } else {
          menu.open = false;
        }
      }
    },

    click(el) {
      if (!el) return;
      el.focus?.();

      // Direct activation avoids invalid scale(Infinity) keyframes from Material Web ripple calculations without manual ripple disabling
      const inner = el.shadowRoot?.querySelector(
        "button, [role='menuitem'], #item"
      );
      if (inner && inner !== el) {
        inner.click();
      } else {
        el.click();
      }
    }
  };

  /**
   * Deep automation module encapsulating model discovery, state caching, and selection.
   */
  class ModelSelector {
    constructor(pickPosition = PICK_POSITION) {
      this.pickPosition = pickPosition;
      this.isSwitching = false;
      this.loggedCurrentModel = false;
      this.cachedAutoBtn = null;
    }

    /**
     * Finds the "Auto" model selector button in the chat bar.
     */
    findAutoTriggerButton() {
      const candidates = findInShadowDom((el) => {
        if (!el || typeof el.tagName !== "string") return false;

        const ariaLabel = (el.getAttribute?.("aria-label") || "").toLowerCase();
        const dataAriaLabel = (
          el.getAttribute?.("data-aria-label") || ""
        ).toLowerCase();

        return (
          el.classList?.contains("action-model-selector") ||
          el.id === "model-selector-menu-anchor" ||
          ariaLabel.includes("choose model") ||
          dataAriaLabel.includes("choose model")
        );
      });

      return candidates.find(isVisible) || null;
    }

    /**
     * Finds all non-"Auto" model options in the opened dropdown and returns
     * either the first or last one based on PICK_POSITION.
     */
    findTargetMenuItem(modelMenu) {
      const items = modelMenu
        ? Array.from(
            modelMenu.querySelectorAll("md-menu-item, [role='menuitem']")
          )
        : findInShadowDom(
            (el) =>
              el.tagName === "MD-MENU-ITEM" ||
              el.getAttribute?.("role") === "menuitem"
          );

      const menuItems = items.filter((el) => {
        if (
          el.hasAttribute?.("disabled") ||
          el.getAttribute?.("aria-disabled") === "true"
        )
          return false;
        const text = (el.textContent || "")
          .replace(
            /(keyboard_arrow_down|expand_more|arrow_drop_down|check)/gi,
            ""
          )
          .trim();

        // Exclude the "Auto" option itself and match actual Gemini models directly
        return /^gemini\b/i.test(text);
      });

      if (menuItems.length === 0) return null;

      return this.pickPosition === "first"
        ? menuItems[0]
        : menuItems[menuItems.length - 1];
    }

    /**
     * Clicks "Auto" and selects the target model item.
     */
    sync() {
      if (this.isSwitching || !document.body) return;

      let autoBtn =
        this.cachedAutoBtn &&
        this.cachedAutoBtn.isConnected &&
        isVisible(this.cachedAutoBtn)
          ? this.cachedAutoBtn
          : null;

      if (!autoBtn) {
        autoBtn = this.findAutoTriggerButton();
        if (autoBtn) this.cachedAutoBtn = autoBtn;
      }
      if (!autoBtn) return;

      const rawText = autoBtn.textContent || "";
      const isAutoText = /\bAuto\b/i.test(rawText);

      if (!isAutoText) {
        if (!this.loggedCurrentModel) {
          const cleanText = rawText
            .replace(/(keyboard_arrow_down|expand_more|arrow_drop_down)/gi, "")
            .trim();
          console.debug(
            `[Gemini Auto Model] Model already set to: "${cleanText}" (no switch needed)`
          );
          this.loggedCurrentModel = true;
        }
        return;
      }

      this.loggedCurrentModel = false;
      console.debug(
        "[Gemini Auto Model] Detected Auto model selector button, initiating switch..."
      );
      this.isSwitching = true;

      try {
        const rootNode = autoBtn.getRootNode?.();
        const modelMenu =
          rootNode?.querySelector?.(
            "md-menu.model-selector-menu, md-menu#model-selector-menu"
          ) ||
          findInShadowDom(
            (el) =>
              el.tagName === "MD-MENU" &&
              el.classList?.contains("model-selector-menu")
          )[0];

        LitMenuAdapter.open(modelMenu, autoBtn);

        let retries = 0;
        const pollMenu = setInterval(() => {
          try {
            retries++;
            const targetOption = this.findTargetMenuItem(modelMenu);

            if (targetOption) {
              clearInterval(pollMenu);
              const modelLabel =
                targetOption.textContent?.trim().replace(/\s+/g, " ") ||
                "target model";
              console.debug(
                `[Gemini Auto Model] Selecting model: ${modelLabel}`
              );
              LitMenuAdapter.click(targetOption);
              setTimeout(() => {
                if (modelMenu?.open) {
                  LitMenuAdapter.close(modelMenu);
                }
                this.isSwitching = false;
              }, 300);
            } else if (retries >= 30) {
              clearInterval(pollMenu);
              console.warn(
                "[Gemini Auto Model] Timed out waiting for model menu options to appear."
              );
              LitMenuAdapter.close(modelMenu);
              this.isSwitching = false;
            }
          } catch (err) {
            clearInterval(pollMenu);
            console.error("[Gemini Auto Model] Error while polling menu:", err);
            LitMenuAdapter.close(modelMenu);
            this.isSwitching = false;
          }
        }, 100);
      } catch (err) {
        console.error(
          "[Gemini Auto Model] Error initiating model switch:",
          err
        );
        this.isSwitching = false;
      }
    }
  }

  /**
   * Observer module encapsulating page mutations, history events, and timing triggers.
   */
  const ChatLifecycleObserver = {
    start(onReady) {
      // Debounced observer to handle page load and "New Chat" navigation
      let debounceTimer = null;
      const observer = new MutationObserver(() => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(onReady, 250);
      });

      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
      }

      // Continuous polling to handle async component mounting inside Shadow DOM
      setInterval(onReady, 800);

      // Hook SPA navigation and history state changes
      window.addEventListener("popstate", () => setTimeout(onReady, 300));
      window.addEventListener("hashchange", () => setTimeout(onReady, 300));

      // Initial switch attempt on load
      setTimeout(onReady, 300);
    }
  };

  // Initialize automation
  const selector = new ModelSelector(PICK_POSITION);
  ChatLifecycleObserver.start(() => selector.sync());
})();
