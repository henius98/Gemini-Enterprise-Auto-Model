(() => {
  "use strict";

  if (window.top !== window) return;

  console.debug(
    `[Gemini Auto Model] Content script active on: ${window.location.href}`
  );

  // 'first' = Picks the first model right below "Auto" (e.g., "Gemini 4 Argon")
  // 'last'  = Picks the bottom model in the menu (e.g., "Gemini 2.5 Pro")
  const PICK_POSITION = "first";

  const DomAdapter = window.DomAdapter;
  const PageLifecycle = window.PageLifecycle;

  /**
   * Deep automation module encapsulating model discovery, state caching, and selection.
   */
  class ModelSelector {
    constructor(pickPosition = PICK_POSITION) {
      this.pickPosition = pickPosition;
      this.isSwitching = false;
      this.lastReportedModel = null;
      this.cachedAutoBtn = null;
    }

    /**
     * Finds the "Auto" model selector button in the chat bar.
     */
    findAutoTriggerButton() {
      return DomAdapter.find((el) => {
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
        : DomAdapter.find(
            (el) =>
              el.tagName === "MD-MENU-ITEM" ||
              el.getAttribute?.("role") === "menuitem",
            document.body,
            { all: true, visibleOnly: false }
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
        this.cachedAutoBtn.isConnected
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
        const cleanText = rawText
          .replace(/(keyboard_arrow_down|expand_more|arrow_drop_down)/gi, "")
          .trim();
        if (this.lastReportedModel !== cleanText) {
          console.debug(
            `[Gemini Auto Model] Model already set to: "${cleanText}" (no switch needed)`
          );
          this.lastReportedModel = cleanText;
        }
        return;
      }

      this.lastReportedModel = null;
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
          rootNode?.querySelector?.("ucs-model-selector")?.shadowRoot?.querySelector(
            "md-menu.model-selector-menu, md-menu#model-selector-menu"
          ) ||
          DomAdapter.find(
            (el) =>
              el.tagName === "MD-MENU" &&
              el.classList?.contains("model-selector-menu"),
            document.body,
            { visibleOnly: false }
          );

        DomAdapter.openMenu(modelMenu, autoBtn);

        let retries = 0;
        const pollMenu = setInterval(() => {
          try {
            if (PageLifecycle && !PageLifecycle.isContextValid()) {
              clearInterval(pollMenu);
              this.isSwitching = false;
              return;
            }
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
              DomAdapter.click(targetOption);
              setTimeout(() => {
                if (modelMenu?.open) {
                  DomAdapter.closeMenu(modelMenu);
                }
              }, 150);

              const switchStart = Date.now();
              const checkDone = setInterval(() => {
                const currentText = autoBtn.textContent || "";
                const stillAuto = /\bAuto\b/i.test(currentText);
                if (!stillAuto || !autoBtn.isConnected || Date.now() - switchStart >= 2500) {
                  clearInterval(checkDone);
                  this.isSwitching = false;
                  if (!stillAuto) {
                    const clean = currentText
                      .replace(/(keyboard_arrow_down|expand_more|arrow_drop_down)/gi, "")
                      .trim();
                    if (this.lastReportedModel !== clean) {
                      console.debug(
                        `[Gemini Auto Model] Model already set to: "${clean}" (no switch needed)`
                      );
                      this.lastReportedModel = clean;
                    }
                  }
                }
              }, 50);
            } else if (retries >= 30) {
              clearInterval(pollMenu);
              console.warn(
                "[Gemini Auto Model] Timed out waiting for model menu options to appear."
              );
              DomAdapter.closeMenu(modelMenu);
              this.isSwitching = false;
            }
          } catch (err) {
            clearInterval(pollMenu);
            if (!PageLifecycle?.isContextValid() || /extension context invalidated/i.test(err?.message || "")) {
              PageLifecycle?.teardown();
            } else {
              console.error("[Gemini Auto Model] Error while polling menu:", err);
            }
            DomAdapter.closeMenu(modelMenu);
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

  const SESSIONS_STORAGE_KEY = "gemini_temp_tab_sessions";

  /**
   * Controller module encapsulating tab-scoped Temporary Chat mode.
   * Tracks all conversations opened in this tab and ensures deletion when the tab is closed.
   */
  class TempChatController {
    constructor(modelSelector) {
      this.modelSelector = modelSelector;
      this.isCleaningUp = false;
      this.isDeletingBatch = false;
      this.isSyncingBanner = false;
      this.isPromptSubmitted = false;
      this.lastClickedSidebarCid = null;
      this.lastKnownCid = this.extractCurrentCid();
      this.cleanupFns = [];
      this.setupTabBus();
      this.setupLifecycleHooks();
      this.setupInteractions();
    }

    destroy() {
      if (this.bus) {
        try {
          this.bus.close();
        } catch {}
        this.bus = null;
      }
      for (const cleanup of this.cleanupFns) {
        try {
          cleanup();
        } catch {}
      }
      this.cleanupFns = [];
    }

    getTabId() {
      let id = sessionStorage.getItem("gemini_temp_tab_id");
      if (!id) {
        id = "tab_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
        sessionStorage.setItem("gemini_temp_tab_id", id);
      }
      return id;
    }

    isTempModeEnabled() {
      return sessionStorage.getItem("gemini_temp_mode_enabled") === "true";
    }

    setTempModeEnabled(enabled) {
      if (enabled) {
        sessionStorage.setItem("gemini_temp_mode_enabled", "true");
        this.recordTabSession();
      } else {
        sessionStorage.removeItem("gemini_temp_mode_enabled");
        this.recordTabSession();
      }
      this.syncUI();
    }

    isCurrentChatTemp() {
      const currentCid = this.extractCurrentCid();
      if (!currentCid) {
        return this.isTempModeEnabled();
      }
      return this.getTabCids().includes(currentCid);
    }

    isActive() {
      return this.isCurrentChatTemp();
    }

    setActive(active) {
      this.setTempModeEnabled(active);
    }

    getTabCids() {
      try {
        const raw = sessionStorage.getItem("gemini_temp_tab_cids");
        return raw ? JSON.parse(raw) : [];
      } catch {
        return [];
      }
    }

    addTabCid(cid) {
      if (!cid) return;
      const cids = this.getTabCids();
      if (!cids.includes(cid)) {
        cids.push(cid);
        try {
          sessionStorage.setItem("gemini_temp_tab_cids", JSON.stringify(cids));
        } catch {}
        console.debug(`[Gemini Temp Chat] Recorded new tab temp chat CID: ${cid}`);
        this.recordTabSession();
      }
    }

    removeTabCid(cid) {
      if (!cid) return;
      const cids = this.getTabCids().filter((c) => c !== cid);
      try {
        if (cids.length > 0) {
          sessionStorage.setItem("gemini_temp_tab_cids", JSON.stringify(cids));
        } else {
          sessionStorage.removeItem("gemini_temp_tab_cids");
        }
      } catch {}
      console.debug(`[Gemini Temp Chat] Reverted temp chat CID to normal: ${cid}`);
      this.recordTabSession();
    }

    clearTabCids() {
      sessionStorage.removeItem("gemini_temp_tab_cids");
      this.recordTabSession();
    }

    getStoredSessions() {
      try {
        const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    }

    saveStoredSessions(sessions) {
      try {
        localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
      } catch {}
    }

    recordTabSession() {
      const tabId = this.getTabId();
      const sessions = this.getStoredSessions();
      const cids = this.getTabCids();
      if (this.isTempModeEnabled() || cids.length > 0) {
        sessions[tabId] = {
          cids: cids,
          lastPing: Date.now(),
          closed: false
        };
      } else {
        delete sessions[tabId];
      }
      this.saveStoredSessions(sessions);
    }

    removeTabSession() {
      const tabId = this.getTabId();
      const sessions = this.getStoredSessions();
      delete sessions[tabId];
      this.saveStoredSessions(sessions);
    }

    extractCurrentCid() {
      try {
        const match = window.location.pathname.match(
          /\/r\/session\/([a-zA-Z0-9_-]+)/
        );
        return match && match[1] && match[1] !== "-" ? match[1] : null;
      } catch {
        return null;
      }
    }

    setupTabBus() {
      try {
        this.bus = new BroadcastChannel("gemini_temp_chat_channel");
        this.bus.onmessage = (event) => {
          if (event.data?.type === "CLEANUP_CIDS" && Array.isArray(event.data.cids)) {
            console.debug("[Gemini Temp Chat] Received cleanup broadcast for CIDs:", event.data.cids);
            this.deleteCids(event.data.cids);
          }
        };
      } catch {
        this.bus = null;
      }
    }

    setupLifecycleHooks() {
      PageLifecycle.onTeardown(() => {
        this.destroy();
      });

      PageLifecycle.onUnload(() => {
        const cids = this.getTabCids();
        if (cids.length > 0) {
          const tabId = this.getTabId();
          const sessions = this.getStoredSessions();
          sessions[tabId] = {
            cids,
            lastPing: Date.now(),
            closed: true
          };
          this.saveStoredSessions(sessions);
          if (this.bus) {
            try {
              this.bus.postMessage({ type: "CLEANUP_CIDS", cids });
            } catch {}
          }
        }
      });
    }

    setupInteractions() {
      const addDocListener = (type, handler, capture = true) => {
        document.addEventListener(type, handler, capture);
        this.cleanupFns.push(() => document.removeEventListener(type, handler, capture));
      };

      // 1. Detect clicks on sidebar conversation items to distinguish opening history vs new chats
      addDocListener(
        "click",
        (e) => {
          const target = e.composedPath ? e.composedPath()[0] : e.target;
          let el = target;
          while (el && el !== document.body && el !== document) {
            if (el.tagName === "A") {
              const href = el.getAttribute?.("href") || "";
              if (href.includes("/session/") && !href.includes("accounts.google.com")) {
                const match = href.match(/\/(?:r\/)?session\/([a-zA-Z0-9_-]+)/i);
                if (match && match[1] && match[1] !== "-") {
                  this.lastClickedSidebarCid = match[1];
                  console.debug(`[Gemini Temp Chat] Clicked sidebar history CID: ${match[1]}`);
                  return;
                }
              }
            }
            el = el.parentElement || (el.getRootNode?.()?.host || null);
          }
        },
        true
      );

      // 2. Detect prompt submission (Enter key or Submit button click)
      addDocListener(
        "keydown",
        (e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            const path = e.composedPath ? e.composedPath() : [e.target];
            const inEditor = path.some(
              (node) =>
                node.classList?.contains?.("ProseMirror") ||
                node.tagName === "TEXTAREA" ||
                node.getAttribute?.("contenteditable") === "true"
            );
            if (inEditor) {
              this.isPromptSubmitted = true;
              setTimeout(() => {
                this.isPromptSubmitted = false;
              }, 5000);
            }
          }
        },
        true
      );

      addDocListener(
        "click",
        (e) => {
          const path = e.composedPath ? e.composedPath() : [e.target];
          const isSubmit = path.some((node) => {
            if (!node || typeof node.tagName !== "string") return false;
            const aria = (
              node.getAttribute?.("aria-label") ||
              node.getAttribute?.("data-aria-label") ||
              ""
            ).toLowerCase();
            return (
              aria === "submit" ||
              aria.includes("send message") ||
              node.classList?.contains?.("send-button")
            );
          });
          if (isSubmit) {
            this.isPromptSubmitted = true;
            setTimeout(() => {
              this.isPromptSubmitted = false;
            }, 5000);
          }
        },
        true
      );
    }

    onLocationChange() {
      const currentCid = this.extractCurrentCid();
      const previousCid = this.lastKnownCid;
      const cidChanged = currentCid !== previousCid;
      this.lastKnownCid = currentCid;

      if (currentCid && cidChanged) {
        const isClickedFromSidebar = this.lastClickedSidebarCid === currentCid;
        const isAlreadyTemp = this.getTabCids().includes(currentCid);

        if (!isAlreadyTemp) {
          if (isClickedFromSidebar) {
            // User opened an existing history chat from sidebar — DO NOT mark as temp!
            console.debug(`[Gemini Temp Chat] Opened existing history chat: ${currentCid} (not temp)`);
            this.lastClickedSidebarCid = null;
          } else if (this.isTempModeEnabled() && (!previousCid || this.isPromptSubmitted)) {
            // Transitioned from New Chat into a new conversation while temp mode is enabled -> new temp chat!
            this.addTabCid(currentCid);
            this.isPromptSubmitted = false;
            console.debug(`[Gemini Temp Chat] Recorded new temporary chat: ${currentCid}`);
          }
        }
      }

      this.syncUI();
    }

    findNewChatButton() {
      return DomAdapter.find((el) => {
        if (!el || typeof el.tagName !== "string") return false;
        if (el.id === "gemini-temp-sidebar-btn") return false;

        const aria = (el.getAttribute?.("aria-label") || "").toLowerCase();
        const dataAria = (el.getAttribute?.("data-aria-label") || "").toLowerCase();
        const text = (el.textContent || "")
          .replace(/(add|edit_square|edit|chat|add_comment)/gi, "")
          .trim()
          .toLowerCase();

        return (
          aria.includes("new chat") ||
          dataAria.includes("new chat") ||
          aria.includes("new conversation") ||
          text === "new chat" ||
          text === "new conversation"
        );
      });
    }

    findSidebarConversationItem(targetCid = null) {
      const cid = targetCid || this.extractCurrentCid();
      return DomAdapter.find((el) => {
        if (!el || el.tagName !== "A") return false;
        if (!el.classList?.contains("list-item")) return false;

        const href = el.getAttribute?.("href") || "";
        if (href.includes("accounts.google.com") || el.closest?.('a[href*="accounts.google.com"]')) {
          return false;
        }
        if (!href.includes("/session/")) return false;

        if (cid) {
          return href.includes(`/session/${cid}`);
        }

        const ariaSelected = el.getAttribute?.("aria-selected") === "true";
        const ariaCurrent =
          el.getAttribute?.("aria-current") === "page" ||
          el.getAttribute?.("aria-current") === "true";
        const isSelected =
          el.classList?.contains("selected") || el.classList?.contains("active");

        return ariaSelected || ariaCurrent || isSelected;
      });
    }

    async deleteConversation(targetCid = null) {
      const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

      for (let attempt = 0; attempt < 4; attempt++) {
        if (PageLifecycle && !PageLifecycle.isContextValid()) return false;
        const item = this.findSidebarConversationItem(targetCid);
        if (!item) {
          if (attempt < 3) {
            await sleep(350);
            continue;
          }
          console.debug(
            `[Gemini Temp Chat] Conversation item ${targetCid || "current"} not found (already deleted or absent).`
          );
          return true;
        }

        item.classList.toggle("action-menu-open", true);
        item.scrollIntoView?.({ block: "nearest", inline: "nearest" });

        const isActionMenuBtn = (el) => {
          if (!el || typeof el.tagName !== "string") return false;
          const isClickable =
            el.tagName === "BUTTON" ||
            el.tagName.startsWith("MD-") ||
            el.getAttribute?.("role") === "button";
          if (!isClickable) return false;

          const id = el.id || "";
          const cls = el.className || "";
          const aria = (
            el.getAttribute?.("aria-label") ||
            el.getAttribute?.("data-aria-label") ||
            ""
          ).toLowerCase();
          const text = (el.textContent || "").trim().toLowerCase();
          return (
            cls.includes("conversation-action-menu-button") ||
            (targetCid && id === `menu-${targetCid}`) ||
            aria.includes("action menu") ||
            aria.includes("more") ||
            text === "more_vert" ||
            text === "more_horiz"
          );
        };

        let moreBtn = DomAdapter.find(isActionMenuBtn, item, { visibleOnly: false });
        if (!moreBtn && item.parentElement) {
          moreBtn = DomAdapter.find(isActionMenuBtn, item.parentElement, { visibleOnly: false });
        }

        if (!moreBtn) {
          item.classList.toggle("action-menu-open", false);
          if (attempt < 3) {
            await sleep(350);
            continue;
          }
          return false;
        }

        DomAdapter.click(moreBtn);

        const deleteMenuItem = await DomAdapter.waitFor(() => {
          return DomAdapter.find(
            (el) => {
              if (!el || typeof el.tagName !== "string") return false;
              const aria = (
                el.getAttribute?.("aria-label") || ""
              ).toLowerCase();
              const text = (el.textContent || "").trim().toLowerCase();
              return (
                (text.includes("delete") || aria.includes("delete")) &&
                (el.tagName === "MD-MENU-ITEM" ||
                  el.getAttribute?.("role") === "menuitem" ||
                  el.tagName === "BUTTON")
              );
            },
            document.body,
            { visibleOnly: false }
          );
        }, 1500);

        if (!deleteMenuItem) {
          const openMenu = DomAdapter.find(
            (el) => el.tagName === "MD-MENU" && el.open,
            document.body,
            { visibleOnly: false }
          );
          if (openMenu) DomAdapter.closeMenu(openMenu);
          item.classList.toggle("action-menu-open", false);
          if (attempt < 3) {
            await sleep(350);
            continue;
          }
          return false;
        }

        DomAdapter.click(deleteMenuItem);

        const confirmBtn = await DomAdapter.waitFor(() => {
          return DomAdapter.find((el) => {
            if (!el || typeof el.tagName !== "string") return false;
            const dialog = el.closest("md-dialog, [role='dialog'], dialog");
            if (!dialog) return false;
            const aria = (
              el.getAttribute?.("aria-label") || ""
            ).toLowerCase();
            const text = (el.textContent || "").trim().toLowerCase();
            return (
              (text === "delete" ||
                aria === "delete" ||
                text.includes("delete") ||
                text.includes("confirm")) &&
              (el.tagName.startsWith("MD-") || el.tagName === "BUTTON")
            );
          });
        }, 1500);

        item.classList.toggle("action-menu-open", false);

        if (confirmBtn) {
          DomAdapter.click(confirmBtn);
          console.debug(
            `[Gemini Temp Chat] Deleted conversation ${targetCid || "current"}.`
          );
          await sleep(400);
          return true;
        } else {
          console.debug(
            `[Gemini Temp Chat] Direct delete executed for ${targetCid || "current"}.`
          );
          await sleep(400);
          return true;
        }
      }

      return false;
    }

    async deleteCids(cids) {
      if (!Array.isArray(cids) || cids.length === 0 || this.isDeletingBatch) return;
      this.isDeletingBatch = true;
      try {
        console.debug("[Gemini Temp Chat] Deleting CIDs:", cids);
        for (const cid of cids) {
          await this.deleteConversation(cid);
          await new Promise((r) => setTimeout(r, 350));
        }
      } finally {
        this.isDeletingBatch = false;
      }
    }

    async checkPendingCleanups() {
      if (this.isCleaningUp || this.isDeletingBatch) return;
      if (PageLifecycle && !PageLifecycle.isContextValid()) return;
      const now = Date.now();
      if (now - (this.lastCleanupCheck || 0) < 15000) return;
      this.lastCleanupCheck = now;
      this.isCleaningUp = true;
      try {
        const newChatBtn = this.findNewChatButton();
        if (!newChatBtn) return;

        const currentTabId = this.getTabId();
        const sessions = this.getStoredSessions();
        const now = Date.now();
        let updated = false;

        for (const [tabId, session] of Object.entries(sessions)) {
          if (PageLifecycle && !PageLifecycle.isContextValid()) break;
          if (tabId === currentTabId) continue;

          const isDead = session.closed || (now - (session.lastPing || 0) > 15000);
          if (!isDead) continue;

          if (!Array.isArray(session.cids) || session.cids.length === 0) {
            delete sessions[tabId];
            updated = true;
            continue;
          }

          const remainingCids = [];
          for (const cid of session.cids) {
            if (PageLifecycle && !PageLifecycle.isContextValid()) break;
            const success = await this.deleteConversation(cid);
            if (!success) {
              remainingCids.push(cid);
            }
            await new Promise((r) => setTimeout(r, 350));
          }

          if (remainingCids.length === 0) {
            delete sessions[tabId];
            updated = true;
          } else if (remainingCids.length !== session.cids.length) {
            session.cids = remainingCids;
            updated = true;
          }
        }

        if (updated) {
          this.saveStoredSessions(sessions);
        }
      } catch (err) {
        console.error("[Gemini Temp Chat] Error checking pending cleanups:", err);
      } finally {
        this.isCleaningUp = false;
      }
    }

    findPromptContainer() {
      const isPromptContainer = (el) =>
        el.tagName === "FORM" ||
        el.classList?.contains("chat-bar") ||
        el.classList?.contains("input-area") ||
        el.classList?.contains("prompt-container") ||
        el.classList?.contains("chat-box") ||
        el.classList?.contains("prompt-box");

      const findAncestor = (start, predicate) => {
        let cur = start;
        while (cur && cur !== document.body && cur !== document) {
          if (predicate(cur)) return cur;
          cur = cur.parentElement || (cur.getRootNode?.()?.host || null);
        }
        return null;
      };

      const autoBtn = this.modelSelector.findAutoTriggerButton();
      if (autoBtn) {
        const match = findAncestor(
          autoBtn,
          (el) =>
            isPromptContainer(el) ||
            (el.querySelector && el.querySelector("textarea, [contenteditable='true']"))
        );
        if (match) return match;
      }

      const input = DomAdapter.find((el) => {
        return (
          el.tagName === "TEXTAREA" || el.getAttribute?.("contenteditable") === "true"
        );
      });
      if (input) {
        return findAncestor(input, isPromptContainer) || input.parentElement;
      }
      return null;
    }

    syncChatBarButton() {
      const anchorBtn = this.modelSelector.findAutoTriggerButton();
      if (!anchorBtn || !anchorBtn.parentElement) return;

      const root = anchorBtn.getRootNode();
      DomAdapter.ensureStyles(root);

      let btn = anchorBtn.parentElement.querySelector("#gemini-temp-chat-bar-btn");
      if (!btn) {
        btn = document.createElement("button");
        btn.id = "gemini-temp-chat-bar-btn";
        btn.className = "gemini-temp-chat-bar-btn";
        btn.type = "button";
        btn.setAttribute("aria-label", "Toggle Temporary Chat");
        btn.title = "Toggle Temporary Chat (all chats in this tab will be deleted upon closing)";
        btn.innerHTML = `
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke-dasharray="3 3"></path>
          </svg>
          <span class="gemini-temp-bar-btn-text">Temp Chat</span>
        `;
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.toggleActive();
        });
        anchorBtn.insertAdjacentElement("afterend", btn);
      }

      const label = btn.querySelector(".gemini-temp-bar-btn-text");
      if (this.isCurrentChatTemp()) {
        btn.classList.add("active");
        btn.title = "Temporary chat is ON — click to revert this chat back to normal";
        if (label) label.textContent = "Temp: ON";
      } else {
        btn.classList.remove("active");
        btn.title = "Toggle Temporary Chat (chats will be deleted upon closing this tab)";
        if (label) label.textContent = "Temp Chat";
      }
    }

    syncSidebarButton() {
      const newChatBtn = this.findNewChatButton();
      if (!newChatBtn || !newChatBtn.parentElement) return;

      const root = newChatBtn.getRootNode();
      DomAdapter.ensureStyles(root);

      let btn = newChatBtn.parentElement.querySelector("#gemini-temp-sidebar-btn");
      if (!btn) {
        btn = document.createElement("button");
        btn.id = "gemini-temp-sidebar-btn";
        btn.className = "list-item gemini-temp-sidebar-btn";
        btn.type = "button";
        btn.setAttribute("aria-label", "Start Temporary Chat");
        btn.title = "Start temporary chat mode in this tab";

        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", "20");
        svg.setAttribute("height", "20");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.style.flexShrink = "0";

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z");
        path.setAttribute("stroke-dasharray", "3 3");
        svg.appendChild(path);

        const title = document.createElement("div");
        title.className = "list-item-title";
        title.textContent = "Temporary chat";

        btn.appendChild(svg);
        btn.appendChild(title);

        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.startSidebarTempChat();
        });
        newChatBtn.insertAdjacentElement("afterend", btn);
      } else if (!btn.querySelector(".list-item-title")) {
        btn.className = "list-item gemini-temp-sidebar-btn";
        btn.textContent = "";

        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", "20");
        svg.setAttribute("height", "20");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.style.flexShrink = "0";

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z");
        path.setAttribute("stroke-dasharray", "3 3");
        svg.appendChild(path);

        const title = document.createElement("div");
        title.className = "list-item-title";
        title.textContent = "Temporary chat";

        btn.appendChild(svg);
        btn.appendChild(title);
      }

      const isCollapsed =
        newChatBtn.parentElement?.classList?.contains("collapsed") ||
        (newChatBtn.offsetWidth > 0 && newChatBtn.offsetWidth <= 48) ||
        (newChatBtn.parentElement?.offsetWidth > 0 && newChatBtn.parentElement.offsetWidth <= 80);
      btn.classList.toggle("collapsed", !!isCollapsed);

      if (this.isTempModeEnabled()) {
        btn.classList.add("active", "selected");
      } else {
        btn.classList.remove("active", "selected");
      }
    }

    syncBanner() {
      if (this.isSyncingBanner) return;
      this.isSyncingBanner = true;

      try {
        DomAdapter.ensureStyles(document);
        const existingBanners = DomAdapter.find(
          (el) => el.id === "gemini-temp-chat-banner",
          document.documentElement,
          { all: true, visibleOnly: false }
        );

        if (!this.isCurrentChatTemp()) {
          existingBanners.forEach((b) => b.remove());
          return;
        }

        if (existingBanners.length > 0) {
          for (let i = 1; i < existingBanners.length; i++) {
            existingBanners[i].remove();
          }
          return;
        }

        const promptContainer = this.findPromptContainer();
        if (!promptContainer) return;

        const root = promptContainer.getRootNode();
        DomAdapter.ensureStyles(root);

        const banner = document.createElement("div");
        banner.id = "gemini-temp-chat-banner";
        banner.className = "gemini-temp-banner";
        banner.innerHTML = `
          <div class="gemini-temp-banner-content">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;color:#c2e7ff;">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" stroke-dasharray="3 3"></path>
            </svg>
            <span class="gemini-temp-banner-text">
              <strong>Temporary Chat is ON</strong> — All chats in this tab will be deleted after closing this tab.
            </span>
          </div>
          <button type="button" id="gemini-temp-chat-end-btn" class="gemini-temp-end-btn" title="Delete all chats opened in this tab now and turn off temporary chat">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
            Delete Tab Chats Now
          </button>
        `;
        banner.querySelector("#gemini-temp-chat-end-btn").addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.endAndCleanupTabChats();
        });

        promptContainer.insertAdjacentElement("beforebegin", banner);
      } finally {
        this.isSyncingBanner = false;
      }
    }

    startSidebarTempChat() {
      console.debug("[Gemini Temp Chat] Enabling temporary chat from sidebar...");
      this.setTempModeEnabled(true);
      const newChatBtn = this.findNewChatButton();
      if (newChatBtn) {
        DomAdapter.click(newChatBtn);
      }
      this.syncUI();
    }

    revertToNormalChat() {
      console.debug("[Gemini Temp Chat] Reverting temporary chat to normal chat...");
      this.setTempModeEnabled(false);
      this.isPromptSubmitted = false;
      const currentCid = this.extractCurrentCid();
      if (currentCid) {
        this.removeTabCid(currentCid);
      }
      const existingBanners = DomAdapter.find(
        (el) => el.id === "gemini-temp-chat-banner",
        document.documentElement,
        { all: true, visibleOnly: false }
      );
      existingBanners.forEach((b) => b.remove());
      this.syncUI();
    }

    toggleActive() {
      if (this.isCurrentChatTemp()) {
        this.revertToNormalChat();
      } else {
        console.debug("[Gemini Temp Chat] Activating temporary chat mode...");
        this.setTempModeEnabled(true);
        const currentCid = this.extractCurrentCid();
        if (currentCid && !this.getTabCids().includes(currentCid)) {
          // On an existing history chat -> switch to New chat so history is never converted
          const newChatBtn = this.findNewChatButton();
          if (newChatBtn) {
            DomAdapter.click(newChatBtn);
          }
        }
        this.syncUI();
      }
    }

    async endAndCleanupTabChats() {
      if (this.isCleaningUp) return;
      this.isCleaningUp = true;
      try {
        const cids = [...this.getTabCids()];
        this.clearTabCids();
        this.setTempModeEnabled(false);
        const existingBanners = DomAdapter.find(
          (el) => el.id === "gemini-temp-chat-banner",
          document.documentElement,
          { all: true, visibleOnly: false }
        );
        existingBanners.forEach((b) => b.remove());
        this.syncUI();

        const newChatBtn = this.findNewChatButton();
        if (newChatBtn) {
          DomAdapter.click(newChatBtn);
          await new Promise((r) => setTimeout(r, 350));
        }

        if (cids.length > 0) {
          console.debug("[Gemini Temp Chat] Deleting tab conversations:", cids);
          await this.deleteCids(cids);
        }
      } catch (err) {
        console.error("[Gemini Temp Chat] Error ending tab chats:", err);
      } finally {
        this.isCleaningUp = false;
      }
    }

    syncSidebarBadges() {
      const cids = this.getTabCids();
      const existingBadges = DomAdapter.find(
        (el) => el.classList?.contains("gemini-temp-badge"),
        document.documentElement,
        { all: true, visibleOnly: false }
      );
      for (const badge of existingBadges) {
        const parentAnchor = badge.closest("a");
        const href = parentAnchor?.getAttribute("href") || "";
        const matchesAny = cids.some((cid) => href.includes(`/session/${cid}`));
        if (!matchesAny) {
          badge.remove();
        }
      }

      if (cids.length === 0) return;

      for (const cid of cids) {
        const item = this.findSidebarConversationItem(cid);
        if (!item) continue;
        const anchor = item.tagName === "A" ? item : item.querySelector("a");
        if (!anchor) continue;

        if (!anchor.querySelector(".gemini-temp-badge")) {
          const badge = document.createElement("span");
          badge.className = "gemini-temp-badge";
          badge.textContent = "[Temp]";
          badge.title = "Temporary chat — will be deleted when this tab closes";
          const titleEl = anchor.querySelector(".conversation-title, [class*='title'], span");
          if (titleEl) {
            titleEl.insertAdjacentElement("afterend", badge);
          } else {
            anchor.appendChild(badge);
          }
        }
      }
    }

    syncUI() {
      this.syncChatBarButton();
      this.syncSidebarButton();
      this.syncBanner();
      this.syncSidebarBadges();
    }

    sync() {
      if (this.isActive()) {
        this.recordTabSession();
      }
      this.onLocationChange();
      this.checkPendingCleanups();
    }
  }

  // Initialize automation
  const selector = new ModelSelector(PICK_POSITION);
  const tempChat = new TempChatController(selector);

  PageLifecycle.onStateChange(() => {
    const isBusyDeleting = tempChat.isCleaningUp || tempChat.isDeletingBatch;
    if (!isBusyDeleting) {
      selector.sync();
    }
    tempChat.sync();
  });
  PageLifecycle.start();
})();
