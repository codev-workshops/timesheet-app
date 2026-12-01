# frontend

- Use Material UI components only; no raw HTML buttons/inputs.
- Keep TypeScript strict — no `any`.
- Do not fetch with raw axios inside components — use the TanStack Query hooks in `src/hooks/`.
- Pages live in `src/pages/`, the app shell is `src/components/Layout.tsx`, the API client is `src/api/client.ts`.
- Tests: Vitest + Testing Library (`npm test`), colocated as `*.test.ts(x)`; mock `../api/client` with `vi.mock` in hook tests.
- `usePredictDuration` (`src/hooks/usePredictDuration.ts`) debounces the description (500 ms), gates on min length (10 chars) and `enabled`, and does not retry on 503 (`isUnavailable`).
