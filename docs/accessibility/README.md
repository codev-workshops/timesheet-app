# Accessibility Compliance — WCAG 2.2 Level AA

## Standard Targeted

The React + Material UI frontend (`frontend/`) targets **WCAG 2.2 Level AA**, which also satisfies **EN 301 549 / European Accessibility Act (EAA)** and **Section 508 / ADA** web accessibility expectations.

## Before & After Recordings

- **Before fixes**: [`before.mp4`](./before.mp4) — demonstrates missing skip link, keyboard-unreachable Dashboard stat cards, unlabeled Edit/Delete and CSV/PDF `IconButton`s, unassociated `Select` labels, `autoFocus` on login, and the baseline `axe-core` violation overlay.
- **After fixes**: [`after.mp4`](./after.mp4) — demonstrates the same keyboard-only flow with the "Skip to main content" link, keyboard-focusable Dashboard stat cards (`CardActionArea`), descriptive accessible names on all icon buttons, properly labeled `Select` controls, visible focus indicators, and 0 `axe-core` violations.

## Automated Audit Results (`@axe-core/playwright`)

Audit tags: `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`.

| Route / State | Baseline ([`baseline-audit.json`](./baseline-audit.json)) | After ([`after-audit.json`](./after-audit.json)) |
|---|---|---|
| `/login` | 0 rule violations (manual: `autoFocus` removed) | 0 rule violations |
| `/dashboard` | 0 rule violations (manual: stat cards unreachable, missing `<h1>`, missing skip link, `mailbox folders` nav label) | 0 rule violations |
| `/clients` | 1 rule (`button-name`, 4 nodes — critical) | 0 rule violations |
| `/clients` (dialog) | 0 rule violations (manual: `autoFocus`, `window.confirm`, `h1`→`h6` table cell) | 0 rule violations |
| `/work-entries` | 1 rule (`button-name`, 4 nodes — critical) | 0 rule violations |
| `/work-entries` (dialog) | 1 rule (`aria-input-field-name`, 1 node — serious) | 0 rule violations |
| `/reports` | 1 rule (`aria-input-field-name`, 1 node — serious) | 0 rule violations |
| **Total** | **4 rule violations, 10 affected nodes** | **0 rule violations, 0 affected nodes** |

## Fixes Mapped to WCAG 2.2 Success Criteria

| File | Fix Applied | WCAG 2.2 Criteria |
|---|---|---|
| `frontend/index.html` | Updated `<title>` from `frontend` to `Time Tracker`. | 2.4.2 Page Titled (A) |
| `frontend/src/theme.ts` | Extracted MUI theme; set high-contrast `text.primary` (`#1a1a1a`), `text.secondary` (`#525252`, >7:1 on white/`#fafafa`), semantic palette colors (`#2e7d32`, `#b45309`, `#c62828`), and `Mui-focusVisible` 3px outline. | 1.4.3 Contrast Minimum (AA), 1.4.11 Non-text Contrast (AA), 2.4.7 Focus Visible (AA), 2.4.13 Focus Appearance |
| `frontend/src/index.css` | Added clear `:focus-visible` outline styles and `@media (prefers-reduced-motion: reduce)` override. | 2.4.7 Focus Visible (AA), 2.3.3 Animation from Interactions |
| `frontend/src/App.tsx` | Added `role="status"` and `aria-live="polite"` to the auth loading state. | 4.1.3 Status Messages (AA) |
| `frontend/src/components/Layout.tsx` | Replaced `aria-label="mailbox folders"` with `aria-label="Main navigation"`; added a focus-visible "Skip to main content" link targeting `<main id="main-content" tabIndex={-1}>`; added `aria-current="page"` on active nav item; marked decorative icons/avatar `aria-hidden="true"`; closed mobile drawer on route change. | 2.4.1 Bypass Blocks (A), 1.3.1 Info and Relationships (A), 4.1.2 Name, Role, Value (A) |
| `frontend/src/pages/LoginPage.tsx` | Removed `autoFocus` from Email input; wired error `Alert` (`id="login-error"`, `role="alert"`) to Email input via `aria-invalid` and `aria-describedby`; labeled loading spinner. | 3.2.1 On Focus (A), 3.3.1 Error Identification (A), 4.1.3 Status Messages (AA) |
| `frontend/src/pages/DashboardPage.tsx` | Wrapped stat cards in `CardActionArea` with `aria-label` so they are keyboard focusable and activatable via Enter/Space; changed page title to `component="h1"`, section/card headings to `component="h2"`, recent entry titles to `component="h3"`; darkened green/amber icon badges to `#2e7d32` / `#b45309` (>=4.5:1 with white). | 2.1.1 Keyboard (A), 1.3.1 Info and Relationships (A), 2.4.6 Headings and Labels (AA), 1.4.3 Contrast Minimum (AA) |
| `frontend/src/pages/ClientsPage.tsx` | Changed title to `component="h1"`; changed table cell `Typography variant="subtitle1"` to `component="span"` to prevent `h1`→`h6` heading skip; added `aria-label="Edit client <name>"` and `aria-label="Delete client <name>"` to icon buttons; removed `autoFocus` from dialog name input; wired dialog error `Alert` with `aria-invalid`/`aria-describedby`; replaced `window.confirm` with accessible MUI confirmation `Dialog` (`aria-labelledby` + `aria-describedby`); added `tabIndex={0}` to `TableContainer` and `role="status"` to loading state. | 4.1.2 Name, Role, Value (A), 1.3.1 Info and Relationships (A), 2.1.1 Keyboard (A), 3.2.1 On Focus (A), 3.3.1 Error Identification (A) |
| `frontend/src/pages/WorkEntriesPage.tsx` | Changed title to `component="h1"`; fixed table cell `h6` heading skip (`component="span"`); added `aria-label="Edit work entry for <client>"` and `aria-label="Delete work entry for <client>"`; associated Client `Select` with `InputLabel` via `id`/`labelId`/`label`; wired invalid fields (`clientId`, `hours`, `date`) with `aria-invalid` and `aria-describedby="work-entry-form-error"`; replaced `window.confirm` with accessible confirmation `Dialog`; added `tabIndex={0}` to `TableContainer` and `role="status"` to loading state. | 1.3.1 Info and Relationships (A), 3.3.1 Error Identification (A), 4.1.2 Name, Role, Value (A), 2.1.1 Keyboard (A) |
| `frontend/src/pages/ReportsPage.tsx` | Changed title to `component="h1"` and summary card labels to `component="h2"`; associated Client `Select` with `InputLabel` via `id`/`labelId`/`label`; added `aria-label="Export report as CSV"` and `aria-label="Export report as PDF"` to export `IconButton`s (wrapped in `<span>` inside `Tooltip`); added `tabIndex={0}` to `TableContainer` and `role="status"` to loading states. | 1.3.1 Info and Relationships (A), 4.1.2 Name, Role, Value (A), 4.1.3 Status Messages (AA) |

## Expected Screen-Reader Announcements (VoiceOver / NVDA)

Because the recordings were captured in a headless Linux Chromium environment without speech synthesis audio, the verified accessible names, roles, and live-region announcements are documented below:

- **Skip link (first Tab stop on authenticated routes)**: `"Skip to main content, link"` → pressing Enter moves focus to `main` (`#main-content`).
- **Primary navigation**: `"Main navigation, navigation"` → active item announced as e.g. `"Dashboard, current page, button"`.
- **Dashboard stat cards**: `"Total Clients: 2, button"`, `"Total Work Entries: 2, button"`, `"Total Hours: 7.50, button"` — all reachable via `Tab` and activatable via `Enter`/`Space`.
- **Clients table actions**: `"Edit client Acme Corp, button"`, `"Delete client Acme Corp, button"`.
- **Work Entries table actions & dialog**: `"Edit work entry for Acme Corp, button"`, `"Delete work entry for Acme Corp, button"`; Client dropdown announced as `"Client, required, combobox"`; submitting empty triggers `"alert: Please select a client"` and marks the field invalid (`aria-invalid="true"`, `aria-describedby="work-entry-form-error"`).
- **Reports controls**: `"Select Client, combobox"`, `"Export report as CSV, button"`, `"Export report as PDF, button"`.
- **Loading states**: `"Loading..., status"` / `"Loading clients, status"` / `"Loading work entries, status"` / `"Loading reports, status"` (`role="status"`, `aria-live="polite"`).

## Automated Regression Prevention

1. **Static analysis (`frontend/eslint.config.js`)**: `eslint-plugin-jsx-a11y` recommended rules + `'no-alert': 'error'`. Run with `cd frontend && npm run lint`.
2. **Real-browser E2E accessibility suite (`frontend/e2e/a11y.spec.ts`)**: `@axe-core/playwright` tests covering all 5 routes, dialogs, validation error states, single-`<h1>` & logical heading order, skip link, keyboard-accessible dashboard cards, and narrow-viewport (`320×568`) WCAG 2.2 AA compliance. Run with `cd frontend && npm run test:a11y` (with backend on `:3001` and frontend on `:5173`).
