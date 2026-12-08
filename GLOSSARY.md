# Glossary

## Domain Modules & Seams

### DOM Adapter
Deep module that encapsulates all web platform interactions with Google Material Web components and open Shadow DOM trees. Hides the recursive `TreeWalker`, Shadow DOM ancestor traversal, Lit menu open/close and ripple safety workarounds, element visibility filtering, and retry polling behind a unified interface (`find`, `closestAcrossShadow`, `click`, `openMenu`, `closeMenu`, `waitFor`, `ensureStyles`).

### Model Selector
Feature module that automates model selection in the Gemini Enterprise chat bar. Inspects the active model button and switches from "Auto" to the configured target Gemini model (`first` flagship or `last`) via the `DOM Adapter` seam.

### Page Lifecycle
Deep module that consolidates all timing triggers, page change signals, and extension context invalidation handling. Encapsulates `MutationObserver`, `popstate`, `hashchange`, interval pulses, `pagehide` unload events, and global context-invalidation guards behind a single lifecycle seam (`start`, `onStateChange`, `onUnload`, `onTeardown`, `isContextValid`, `isContextInvalidError`, `teardown`).

### Session Store
Persistence seam managing temporary chat state. Coordinates tab-scoped ephemeral flags and conversation IDs in `sessionStorage` with crash-surviving cleanup queues, reload grace windows, and atomic per-tab reconciliation in `localStorage`.

### Temporary Chat (Enterprise)
Feature module providing tab-scoped ephemeral conversation sessions in Gemini Enterprise (`vertexaisearch.cloud.google.com`). Injects chat-bar and sidebar toggles, a status banner with a "Delete Tab Chats Now" action, and `[Temp]` sidebar badges; tracks conversation identifiers opened in the active tab; allows reverting temporary conversations back to normal chat by toggling either button again; preserves temporary chats during in-tab navigation; and queues tab conversations for automatic deletion by another open tab or on next visit after the tab closes.

### Public Temporary Chat
Feature module (`gemini-public.js`) for public Gemini (`gemini.google.com`). Hooks the native Temporary Chat toggle so every new chat in the active tab stays temporary until the user turns Temporary Chat off or closes the tab.
