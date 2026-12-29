# SDD + TDD Engineering Workflow

Use this workflow for every non-trivial feature or bug fix in Career Command Center:

## 1. Spec-Driven Development (SDD)
Before writing implementation code:
1. Write or update a concise spec under `/docs/<FEATURE>_SPEC.md`.
2. Explicitly define:
   - Inputs, outputs, and valid value ranges/invariants (e.g., score bands, enum allowed values, optional vs required DB fields).
   - Edge cases and failure modes (e.g., LLM wrong scale, rate limits `429`/`503`, empty strings, schema drift).
   - Concrete acceptance criteria as checkboxes.

## 2. Test-Driven Development (TDD — Red → Green → Refactor)
1. **RED**: Write automated tests in `tests/*.test.ts` (using Node's built-in `node:test` + `assert/strict`, run via `npx tsx --test tests/*.test.ts`) covering every invariant and the exact reported bug **before** implementing the fix.
2. Confirm the new tests fail against the old/stub implementation (or catch the missing behavior).
3. **GREEN**: Implement the minimum clean, modular code needed to satisfy the spec and make all tests pass.
4. **REFACTOR**: Review your own diff for edge cases, silent clamping, dead code, security rule sync (`firebase-blueprint.json` + `firestore.rules`), and quota impact.

## 3. End-to-End Verification Gate
Never declare done until all of these pass:
1. `npx tsx --test tests/*.test.ts` — 100% passing unit tests.
2. `npx eslint firestore.rules` (if rules changed) — 0 errors, then deploy rules.
3. `npm run build` / `compile_applet` and `npm run lint` (`tsc --noEmit`) — 0 errors.
4. Restart the dev server if `server.ts` changed and run live smoke checks against real endpoints (verifying actual JSON output, not just HTTP 200).
5. Explicitly call out any external limits discovered (e.g., API Free Tier quota) or data migrations needed.
