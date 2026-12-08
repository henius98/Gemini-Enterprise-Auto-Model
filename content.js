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
     * Returns the cached model selector button if still connected, otherwise searches the DOM.
     */
    getAutoTriggerButton() {
      if (this.cachedAutoBtn && this.cachedAutoBtn.isConnected) {
        return this.cachedAutoBtn;
      }
      const btn = this.findAutoTriggerButton();
      this.cachedAutoBtn = btn || null;
      return this.cachedAutoBtn;
    }

    /**
     * Logs the active non-Auto model once per change.
     */
    reportSelectedModel(rawText) {
      const cleanText = (rawText || "")
        .replace(/(keyboard_arrow_down|expand_more|arrow_drop_down)/gi, "")
        .trim();
      if (this.lastReportedModel !== cleanText) {
        console.debug(
          `[Gemini Auto Model] Model already set to: "${cleanText}" (no switch needed)`
        );
        this.lastReportedModel = cleanText;
      }
    }

    /**
     * Finds the model selector menu via DomAdapter without manual shadow traversal.
     */
    findModelMenu(autoBtn) {
      const isModelMenu = (el) =>
        el.tagName === "MD-MENU" &&
        (el.classList?.contains("model-selector-menu") ||
          el.id === "model-selector-menu");

      const rootNode = autoBtn.getRootNode?.();
      return (
        (rootNode && DomAdapter.find(isModelMenu, rootNode, { visibleOnly: false })) ||
        DomAdapter.find(isModelMenu, document.body, { visibleOnly: false })
      );
    }

    /**
     * Clicks "Auto" and selects the target model item.
     */
    async sync() {
      if (this.isSwitching || !document.body) return;

      const autoBtn = this.getAutoTriggerButton();
      if (!autoBtn) return;

      const rawText = autoBtn.textContent || "";
      const isAutoText = /\bAuto\b/i.test(rawText);

      if (!isAutoText) {
        this.reportSelectedModel(rawText);
        return;
      }

      this.lastReportedModel = null;
      console.debug(
        "[Gemini Auto Model] Detected Auto model selector button, initiating switch..."
      );
      this.isSwitching = true;

      let modelMenu = null;
      try {
        modelMenu = this.findModelMenu(autoBtn);
        DomAdapter.openMenu(modelMenu, autoBtn);

        const targetOption = await DomAdapter.waitFor(
          () => this.findTargetMenuItem(modelMenu),
          3000,
          100
        );

        if (!targetOption) {
          console.warn(
            "[Gemini Auto Model] Timed out waiting for model menu options to appear."
          );
          DomAdapter.closeMenu(modelMenu);
          return;
        }

        const modelLabel =
          targetOption.textContent?.trim().replace(/\s+/g, " ") ||
          "target model";
        console.debug(
          `[Gemini Auto Model] Selecting model: ${modelLabel}`
        );
        DomAdapter.click(targetOption);
        setTimeout(() => DomAdapter.closeMenu(modelMenu), 150);

        await DomAdapter.waitFor(
          () => !autoBtn.isConnected || !/\bAuto\b/i.test(autoBtn.textContent || ""),
          2500,
          50
        );

        const currentText = autoBtn.textContent || "";
        if (!/\bAuto\b/i.test(currentText)) {
          this.reportSelectedModel(currentText);
        }
      } catch (err) {
        if (PageLifecycle?.isContextInvalidError(err)) {
          PageLifecycle.teardown();
        } else {
          console.error("[Gemini Auto Model] Error during model switch:", err);
        }
        DomAdapter.closeMenu(modelMenu);
      } finally {
        this.isSwitching = false;
      }
    }
  }

  const STORAGE_KEYS = Object.freeze({
    TAB_ID: "gemini_temp_tab_id",
    MODE_ENABLED: "gemini_temp_mode_enabled",
    TAB_CIDS: "gemini_temp_tab_cids",
    SESSIONS: "gemini_temp_tab_sessions"
  });
  const CLOSED_GRACE_MS = 5000;
  const STALE_SESSION_MS = 15000;
  const PROMPT_SUBMIT_WINDOW_MS = 30000;
  const TEMP_CHAT_ICON_PATH =
    "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z";

  /**
   * Persistence seam managing tab-scoped temporary chat flags in sessionStorage
   * and crash-surviving cleanup queues in localStorage.
   */
  class SessionStore {
    constructor({
      sessionStorageRef = window.sessionStorage,
      localStorageRef = window.localStorage
    } = {}) {
      this.sessionStorage = sessionStorageRef;
      this.localStorage = localStorageRef;
    }

    getTabId() {
      let id = this.sessionStorage.getItem(STORAGE_KEYS.TAB_ID);
      if (!id) {
        id = "tab_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
        this.sessionStorage.setItem(STORAGE_KEYS.TAB_ID, id);
      }
      return id;
    }

    isTempModeEnabled() {
      return this.sessionStorage.getItem(STORAGE_KEYS.MODE_ENABLED) === "true";
    }

    setTempModeEnabled(enabled) {
      if (enabled) {
        this.sessionStorage.setItem(STORAGE_KEYS.MODE_ENABLED, "true");
      } else {
        this.sessionStorage.removeItem(STORAGE_KEYS.MODE_ENABLED);
      }
      this.recordTabSession();
    }

    getTabCids() {
      try {
        const raw = this.sessionStorage.getItem(STORAGE_KEYS.TAB_CIDS);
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
          this.sessionStorage.setItem(STORAGE_KEYS.TAB_CIDS, JSON.stringify(cids));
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
          this.sessionStorage.setItem(STORAGE_KEYS.TAB_CIDS, JSON.stringify(cids));
        } else {
          this.sessionStorage.removeItem(STORAGE_KEYS.TAB_CIDS);
        }
      } catch {}
      console.debug(`[Gemini Temp Chat] Reverted temp chat CID to normal: ${cid}`);
      this.recordTabSession();
    }

    hasActiveSession() {
      return this.isTempModeEnabled() || this.getTabCids().length > 0;
    }

    getStoredSessions() {
      try {
        const raw = this.localStorage.getItem(STORAGE_KEYS.SESSIONS);
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    }

    saveStoredSessions(sessions) {
      try {
        this.localStorage.setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(sessions));
      } catch {}
    }

    recordTabSession(now = Date.now()) {
      const tabId = this.getTabId();
      const sessions = this.getStoredSessions();
      const cids = this.getTabCids();
      if (this.isTempModeEnabled() || cids.length > 0) {
        sessions[tabId] = {
          cids,
          lastPing: now,
          closed: false
        };
      } else {
        delete sessions[tabId];
      }
      this.saveStoredSessions(sessions);
    }

    markTabClosed(now = Date.now()) {
      const cids = this.getTabCids();
      if (cids.length === 0) return;
      const tabId = this.getTabId();
      const sessions = this.getStoredSessions();
      sessions[tabId] = {
        cids,
        lastPing: now,
        closed: true
      };
      this.saveStoredSessions(sessions);
    }

    isSessionDead(session, now = Date.now()) {
      if (!session) return false;
      const age = now - (session.lastPing || 0);
      return (session.closed && age > CLOSED_GRACE_MS) || age > STALE_SESSION_MS;
    }

    getDeadSessions(now = Date.now()) {
      const currentTabId = this.getTabId();
      const sessions = this.getStoredSessions();
      const dead = [];
      for (const [tabId, session] of Object.entries(sessions)) {
        if (tabId === currentTabId) continue;
        if (this.isSessionDead(session, now)) {
          dead.push([tabId, session]);
        }
      }
      return dead;
    }

    pruneEmptyDeadSession(tabId, now = Date.now()) {
      const sessions = this.getStoredSessions();
      const session = sessions[tabId];
      if (!session || !this.isSessionDead(session, now)) return;
      if (!Array.isArray(session.cids) || session.cids.length === 0) {
        delete sessions[tabId];
        this.saveStoredSessions(sessions);
      }
    }

    reconcileDeadTab(tabId, deletedCids, now = Date.now()) {
      const sessions = this.getStoredSessions();
      const session = sessions[tabId];
      if (!session || !this.isSessionDead(session, now)) return;

      const deletedSet = new Set(deletedCids);
      const remainingCids = (Array.isArray(session.cids) ? session.cids : []).filter(
        (cid) => !deletedSet.has(cid)
      );

      if (remainingCids.length === 0) {
        delete sessions[tabId];
        this.saveStoredSessions(sessions);
      } else if (remainingCids.length !== (session.cids?.length || 0)) {
        session.cids = remainingCids;
        this.saveStoredSessions(sessions);
      }
    }
  }

  /**
   * Controller module encapsulating tab-scoped Temporary Chat mode.
   * Tracks all conversations opened in this tab and ensures deletion when the tab is closed.
   */
  class TempChatController {
    constructor(modelSelector, store = new SessionStore()) {
      this.modelSelector = modelSelector;
      this.store = store;
      this.isCleaningUp = false;
      this.isDeletingBatch = false;
      this.isSyncingBanner = false;
      this.isPromptSubmitted = false;
      this.isProgrammaticNewChatClick = false;
      this.promptSubmitTimer = null;
      this.lastClickedSidebarCid = null;
      this.lastKnownCid = this.extractCurrentCid();
      this.cachedNewChatBtn = null;
      this.cachedBanner = null;
      this.hasInjectedBadges = false;
      this.cleanupFns = [];
      this.setupLifecycleHooks();
      this.setupInteractions();
    }

    isBusyDeleting() {
      return this.isCleaningUp || this.isDeletingBatch;
    }

    markPromptSubmitted() {
      this.isPromptSubmitted = true;
      if (this.promptSubmitTimer) clearTimeout(this.promptSubmitTimer);
      this.promptSubmitTimer = setTimeout(() => {
        this.isPromptSubmitted = false;
        this.promptSubmitTimer = null;
      }, PROMPT_SUBMIT_WINDOW_MS);
    }

    destroy() {
      if (this.promptSubmitTimer) {
        clearTimeout(this.promptSubmitTimer);
        this.promptSubmitTimer = null;
      }
      for (const cleanup of this.cleanupFns) {
        try {
          cleanup();
        } catch {}
      }
      this.cleanupFns = [];
    }

    isCurrentChatTemp() {
      const currentCid = this.extractCurrentCid();
      if (!currentCid) {
        return this.store.isTempModeEnabled();
      }
      return this.store.getTabCids().includes(currentCid);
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

    setupLifecycleHooks() {
      PageLifecycle?.onTeardown?.(() => {
        this.destroy();
      });

      PageLifecycle?.onUnload?.(() => {
        this.store.markTabClosed();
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
          const anchor = DomAdapter.closestAcrossShadow(target, (el) => {
            if (el.tagName !== "A") return false;
            const href = el.getAttribute?.("href") || "";
            return href.includes("/session/") && !href.includes("accounts.google.com");
          });
          if (!anchor) return;
          const href = anchor.getAttribute?.("href") || "";
          const match = href.match(/\/(?:r\/)?session\/([a-zA-Z0-9_-]+)/i);
          if (match && match[1] && match[1] !== "-") {
            this.lastClickedSidebarCid = match[1];
            console.debug(`[Gemini Temp Chat] Clicked sidebar history CID: ${match[1]}`);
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
              this.markPromptSubmitted();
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
            this.markPromptSubmitted();
          }
        },
        true
      );

      // 3. Detect user clicks on native "New chat" button to switch back to normal chat mode
      addDocListener(
        "click",
        (e) => {
          if (e.isTrusted === false || this.isProgrammaticNewChatClick) return;
          if (!this.store.isTempModeEnabled()) return;

          const target = e.composedPath ? e.composedPath()[0] : e.target;
          const newChatBtn = DomAdapter.closestAcrossShadow(
            target,
            (el) => el === this.cachedNewChatBtn || this.isNewChatButton(el)
          );
          if (!newChatBtn) return;

          console.debug("[Gemini Temp Chat] User clicked New chat — switching back to normal chat mode.");
          this.store.setTempModeEnabled(false);
          this.isPromptSubmitted = false;
          this.syncUI();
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
        const isAlreadyTemp = this.store.getTabCids().includes(currentCid);

        if (!isAlreadyTemp) {
          if (isClickedFromSidebar) {
            // User opened an existing history chat from sidebar — DO NOT mark as temp!
            console.debug(`[Gemini Temp Chat] Opened existing history chat: ${currentCid} (not temp)`);
            this.lastClickedSidebarCid = null;
          } else if (this.store.isTempModeEnabled() && (!previousCid || this.isPromptSubmitted)) {
            // Transitioned from New Chat into a new conversation while temp mode is enabled -> new temp chat!
            this.store.addTabCid(currentCid);
            this.isPromptSubmitted = false;
            console.debug(`[Gemini Temp Chat] Recorded new temporary chat: ${currentCid}`);
          }
        }
      }

      this.syncUI();
    }

    isNewChatButton(el) {
      if (!el || typeof el.tagName !== "string") return false;
      if (el.id === "gemini-temp-sidebar-btn") return false;

      const aria = (el.getAttribute?.("aria-label") || "").toLowerCase();
      const dataAria = (el.getAttribute?.("data-aria-label") || "").toLowerCase();
      const text = (el.textContent || "")
        .replace(/\b(edit_square|add_comment|add|edit)\b/gi, "")
        .trim()
        .toLowerCase();

      return (
        aria.includes("new chat") ||
        dataAria.includes("new chat") ||
        aria.includes("new conversation") ||
        text === "new chat" ||
        text === "new conversation"
      );
    }

    findNewChatButton() {
      return DomAdapter.find((el) => this.isNewChatButton(el));
    }

    clickNewChatButton() {
      const newChatBtn = this.getNewChatButton();
      if (!newChatBtn) return false;
      this.isProgrammaticNewChatClick = true;
      try {
        DomAdapter.click(newChatBtn);
      } finally {
        this.isProgrammaticNewChatClick = false;
      }
      return true;
    }

    getNewChatButton() {
      if (this.cachedNewChatBtn && this.cachedNewChatBtn.isConnected) {
        return this.cachedNewChatBtn;
      }
      const btn = this.findNewChatButton();
      this.cachedNewChatBtn = btn || null;
      return this.cachedNewChatBtn;
    }

    isSidebarCollapsed(newChatBtn = this.getNewChatButton()) {
      if (!newChatBtn) return true;
      return Boolean(
        newChatBtn.parentElement?.classList?.contains("collapsed") ||
        (newChatBtn.offsetWidth > 0 && newChatBtn.offsetWidth <= 48) ||
        (newChatBtn.parentElement?.offsetWidth > 0 && newChatBtn.parentElement.offsetWidth <= 80)
      );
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

    hasVisibleSidebarConversations() {
      return Boolean(
        DomAdapter.find((el) => {
          if (!el || el.tagName !== "A") return false;
          if (!el.classList?.contains("list-item")) return false;
          const href = el.getAttribute?.("href") || "";
          return href.includes("/session/") && !href.includes("accounts.google.com");
        })
      );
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
          if (this.isSidebarCollapsed() || !this.hasVisibleSidebarConversations()) {
            console.debug(
              `[Gemini Temp Chat] Sidebar collapsed or still loading; deferring deletion for ${targetCid || "current"}.`
            );
            return false;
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

    async deleteCids(cids, onDeleted = null) {
      if (!Array.isArray(cids) || cids.length === 0 || this.isDeletingBatch) return [];
      this.isDeletingBatch = true;
      const deleted = [];
      try {
        console.debug("[Gemini Temp Chat] Deleting CIDs:", cids);
        for (const cid of cids) {
          const success = await this.deleteConversation(cid);
          if (success) {
            deleted.push(cid);
            onDeleted?.(cid);
          }
          await new Promise((r) => setTimeout(r, 350));
        }
      } finally {
        this.isDeletingBatch = false;
      }
      return deleted;
    }

    async checkPendingCleanups() {
      if (this.isCleaningUp || this.isDeletingBatch) return;
      if (PageLifecycle && !PageLifecycle.isContextValid()) return;
      const now = Date.now();
      if (now - (this.lastCleanupCheck || 0) < 15000) return;
      this.lastCleanupCheck = now;
      this.isCleaningUp = true;
      try {
        const newChatBtn = this.getNewChatButton();
        if (!newChatBtn) return;

        const deadSessions = this.store.getDeadSessions(Date.now());
        for (const [tabId, session] of deadSessions) {
          if (PageLifecycle && !PageLifecycle.isContextValid()) break;

          if (!Array.isArray(session.cids) || session.cids.length === 0) {
            this.store.pruneEmptyDeadSession(tabId);
            continue;
          }

          const deletedCids = [];
          for (const cid of session.cids) {
            if (PageLifecycle && !PageLifecycle.isContextValid()) break;
            const success = await this.deleteConversation(cid);
            if (success) {
              deletedCids.push(cid);
            }
            await new Promise((r) => setTimeout(r, 350));
          }

          if (deletedCids.length > 0) {
            this.store.reconcileDeadTab(tabId, deletedCids);
          }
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

      const autoBtn = this.modelSelector.getAutoTriggerButton();
      if (autoBtn) {
        const container = DomAdapter.closestAcrossShadow(
          autoBtn,
          (cur) =>
            isPromptContainer(cur) ||
            Boolean(cur.querySelector && cur.querySelector("textarea, [contenteditable='true']"))
        );
        if (container) return container;
      }

      const input = DomAdapter.find((el) => {
        return (
          el.tagName === "TEXTAREA" || el.getAttribute?.("contenteditable") === "true"
        );
      });
      if (input) {
        return DomAdapter.closestAcrossShadow(input, isPromptContainer) || input.parentElement;
      }
      return null;
    }

    syncChatBarButton() {
      const anchorBtn = this.modelSelector.getAutoTriggerButton();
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
            <path d="${TEMP_CHAT_ICON_PATH}" stroke-dasharray="3 3"></path>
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

    populateSidebarButtonContent(btn) {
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
      path.setAttribute("d", TEMP_CHAT_ICON_PATH);
      path.setAttribute("stroke-dasharray", "3 3");
      svg.appendChild(path);

      const title = document.createElement("div");
      title.className = "list-item-title";
      title.textContent = "Temporary chat";

      btn.appendChild(svg);
      btn.appendChild(title);
    }

    syncSidebarButton() {
      const newChatBtn = this.getNewChatButton();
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
        this.populateSidebarButtonContent(btn);

        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.toggleSidebarTempChat();
        });
        newChatBtn.insertAdjacentElement("afterend", btn);
      } else if (!btn.querySelector(".list-item-title")) {
        btn.className = "list-item gemini-temp-sidebar-btn";
        btn.textContent = "";
        this.populateSidebarButtonContent(btn);
      }

      btn.classList.toggle("collapsed", this.isSidebarCollapsed(newChatBtn));

      if (this.store.isTempModeEnabled()) {
        btn.classList.add("active", "selected");
      } else {
        btn.classList.remove("active", "selected");
      }
    }

    syncBanner() {
      if (this.isSyncingBanner) return;
      this.isSyncingBanner = true;

      try {
        const shouldShow = this.isCurrentChatTemp();
        if (!shouldShow) {
          if (this.cachedBanner) {
            this.cachedBanner.remove();
            this.cachedBanner = null;
          }
          return;
        }

        if (this.cachedBanner && this.cachedBanner.isConnected) {
          return;
        }

        DomAdapter.ensureStyles(document);
        const existingBanners = DomAdapter.find(
          (el) => el.id === "gemini-temp-chat-banner",
          document.documentElement,
          { all: true, visibleOnly: false }
        );

        if (existingBanners.length > 0) {
          this.cachedBanner = existingBanners[0];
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
              <path d="${TEMP_CHAT_ICON_PATH}" stroke-dasharray="3 3"></path>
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
        this.cachedBanner = banner;
      } finally {
        this.isSyncingBanner = false;
      }
    }

    toggleSidebarTempChat() {
      if (this.isCurrentChatTemp() || this.store.isTempModeEnabled()) {
        this.revertToNormalChat();
      } else {
        this.startSidebarTempChat();
      }
    }

    startSidebarTempChat() {
      console.debug("[Gemini Temp Chat] Enabling temporary chat from sidebar...");
      this.store.setTempModeEnabled(true);
      this.clickNewChatButton();
      this.syncUI();
    }

    revertToNormalChat() {
      console.debug("[Gemini Temp Chat] Reverting temporary chat to normal chat...");
      this.store.setTempModeEnabled(false);
      this.isPromptSubmitted = false;
      const currentCid = this.extractCurrentCid();
      if (currentCid) {
        this.store.removeTabCid(currentCid);
      }
      this.syncUI();
    }

    toggleActive() {
      if (this.isCurrentChatTemp()) {
        this.revertToNormalChat();
      } else {
        console.debug("[Gemini Temp Chat] Activating temporary chat mode...");
        this.store.setTempModeEnabled(true);
        const currentCid = this.extractCurrentCid();
        if (currentCid && !this.store.getTabCids().includes(currentCid)) {
          // On an existing history chat -> switch to New chat so history is never converted
          this.clickNewChatButton();
        }
        this.syncUI();
      }
    }

    async endAndCleanupTabChats() {
      if (this.isCleaningUp) return;
      this.isCleaningUp = true;
      try {
        const cids = [...this.store.getTabCids()];
        this.store.setTempModeEnabled(false);
        this.syncUI();

        if (this.clickNewChatButton()) {
          await new Promise((r) => setTimeout(r, 350));
        }

        if (cids.length > 0) {
          console.debug("[Gemini Temp Chat] Deleting tab conversations:", cids);
          await this.deleteCids(cids, (deletedCid) => {
            this.store.removeTabCid(deletedCid);
          });
        }
        this.syncUI();
      } catch (err) {
        console.error("[Gemini Temp Chat] Error ending tab chats:", err);
      } finally {
        this.isCleaningUp = false;
      }
    }

    syncSidebarBadges() {
      const cids = this.store.getTabCids();
      if (cids.length === 0 && !this.hasInjectedBadges) return;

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

      if (cids.length === 0) {
        this.hasInjectedBadges = false;
        return;
      }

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
          this.hasInjectedBadges = true;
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
      if (this.store.hasActiveSession()) {
        this.store.recordTabSession();
      }
      this.onLocationChange();
      this.checkPendingCleanups();
    }
  }

  window.ModelSelector = ModelSelector;
  window.SessionStore = SessionStore;
  window.TempChatController = TempChatController;

  // Initialize automation when running as a real content script
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id) {
    const selector = new ModelSelector(PICK_POSITION);
    const tempChat = new TempChatController(selector);

    PageLifecycle.onStateChange(() => {
      if (!tempChat.isBusyDeleting()) {
        selector.sync();
      }
      tempChat.sync();
    });
    PageLifecycle.start();
  }
})();
