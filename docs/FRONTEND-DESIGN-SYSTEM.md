# HomeStock — Frontend Design System

## 1. Visual Direction
Clean, warm-utilitarian **Pantry Workspace** focused on instant expiration readability, calm surface hierarchy, and comfortable touch targets.

## 2. Color Tokens (`apps/web/src/styles/index.css`)

| Token | Hex | Role |
|---|---|---|
| `--color-canvas` | `#FAF9F7` | Warm Alabaster page background |
| `--color-surface` | `#FFFFFF` | Tables, forms, cards, sidebar |
| `--color-ink` | `#1C1917` | Primary text |
| `--color-muted` | `#57534E` | Secondary/helper text |
| `--color-brand-600` | `#0F6B54` | Deep Pantry Teal-Green primary actions |
| `--color-danger-fg` / `bg` | `#B42318` / `#FEF3F2` | Expired / destructive actions |
| `--color-warning-fg` / `bg` | `#B54708` / `#FFFAEB` | Expiring soon / attention banner |
| `--color-success-fg` / `bg` | `#067647` / `#ECFDF3` | Fresh / confirmation messages |

## 3. Typography & Accessibility Rules
- Font stack: `"Inter"`, system sans fallback, `tabular-nums` for quantities and ISO dates.
- Sentence case for labels and headings (no ALL-CAPS eyebrows).
- Expiration badges always pair **icon + text** (never color alone).
- Interactive buttons use `min-h-[36px]` (`sm`), `min-h-[40px]` (`md`), `min-h-[44px]` (`lg`).
- Global `:focus-visible` ring and `@media (prefers-reduced-motion: reduce)` honored.

## 4. Shared Components (`apps/web/src/components/ui/index.tsx`)
`Button`, `Input` (with `hint` & `aria-describedby` + required marker), `Select`, `Card`, `ExpiryBadge`, `PageHeader`, `EmptyState`, `Alert` (with icon & optional dismiss), `Skeleton`, `Modal` (`useId`, `Escape`, backdrop click, body scroll lock), `ConfirmDialog`.
