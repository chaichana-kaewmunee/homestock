# HomeStock — Frontend UX/UI Audit

## Initial Findings (Phase 0 — Read-Only)

| Area | Issue Found | Root Cause | User Impact |
|---|---|---|---|
| Inventory safety | `Archive` executed immediately without confirmation | Missing `ConfirmDialog` component | Risk of accidental archival |
| Modal accessibility | No `Escape` close, no backdrop click, static `id="modal-title"` | Minimal modal implementation | Poor keyboard UX; duplicate ID risk |
| Mobile inventory | 6-column table required horizontal scroll at `375px` | No mobile card list layout | Difficult scanning on phones |
| Inventory filtering | No `Clear filters`, no `Low stock only` toggle, un-debounced search, missing `expiryDate` text | Incomplete filter state controls | High interaction friction & extra API calls |
| Dashboard hierarchy | 5 identical stat cards, raw movement enum (`initial_stock`), no priority banner | Flat visual weight | Slow urgency detection |
| Navigation | Flat 9-item sidebar, no skip-to-content link, no `Escape` close on mobile drawer, no back links | Missing IA grouping | Harder orientation |
| Feedback & loading | Plain `"Loading..."` text, non-dismissible `Alert` | Missing `Skeleton` primitive | Layout jump & unclear feedback |
| Design tokens | Only `--color-brand-*` defined; no `prefers-reduced-motion` | Minimal initial stylesheet | Inconsistent semantic colors |
