# Glossary

## Domain Modules & Seams

### DOM Adapter
Deep module that encapsulates all web platform interactions with Google Material Web components and open Shadow DOM trees. Hides the recursive `TreeWalker`, Lit ripple calculation safety workarounds, element visibility filtering, and retry polling behind a unified four-method interface (`find`, `click`, `waitFor`, `ensureStyles`).

### Model Selector
Feature module that automates model selection in the Gemini Enterprise chat bar. Inspects the active model button and switches from "Auto" to the latest flagship model via the `DOM Adapter` seam.

### Page Lifecycle
Deep module that consolidates all timing triggers and page change signals. Encapsulates `MutationObserver`, `History` API proxying (`pushState`, `replaceState`), `popstate`, `hashchange`, interval pulses, and `pagehide` unload events into a single subscription seam (`onStateChange`, `onUnload`).

### Session Store
Persistence seam managing temporary chat state. Coordinates tab-scoped ephemeral flags in `sessionStorage` with crash-surviving cleanup queues in `localStorage`.

### Temporary Chat
Feature module providing tab-scoped ephemeral conversation sessions in Gemini Enterprise. Injects user toggles, tracks all conversation identifiers opened in the active tab, allows reverting temporary conversations back to normal chat by toggling the button again, preserves them during in-tab navigation, and automatically deletes all tab conversations when the tab is closed.
