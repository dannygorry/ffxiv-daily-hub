# FFXIV Daily Hub: suggested improvements

Reviewed 2026-12-11, updated the same day after two rounds of fixes. "Confirmed" means checked by running code; "Likely" means found by reading code and still to be verified. Status: **Done**, **Awaiting approval**, **Skipped** (with reason) or **Not started**. The prompt at the end is for a new Claude Code session opened in this folder.

Test status (after the fixes, uncommitted changes on top of `f23f7e1`):
- `npm test`: **62 passed, 0 failed** (45 existing + 7 in `src/lib/push/deliver.test.ts` and `src/lib/ffxiv/image-proxy-url.test.ts` + 10 in `src/lib/supabase/rls.test.ts`).
- `npx tsc --noEmit`: **passed**, no errors.
- `npm run build`: **passed**.
- `npm run lint`: **failed, 25 errors and 11 warnings**, none in changed files (see "Lint" below).
- `npm run test:e2e`: **not run**. Needs `.env.local` with Supabase keys; none is present.
- RLS checks: `src/lib/supabase/rls.test.ts` applies all 18 migrations to PGlite (Postgres in WASM) with minimal stubs of Supabase's `auth` and `storage` schemas and roles. It is not real Supabase.
- Migration `018` has **not** been applied to any real Supabase project.

**Bugs**
- **Done.** Confirmed: push reminders never sent. As `anon` (the cookie client with no session, which is what the cron call gets), both reminder queries returned 0 rows; as `service_role` they returned the opted-in user. `src/app/api/push/send/route.ts` now uses `createServiceClient()`.
- **Done.** Confirmed: re-marking a completed checklist item failed. A second upsert raised `new row violates row-level security policy (USING expression) for table "checklist_state"`, because the table has no UPDATE policy. `ON CONFLICT DO NOTHING` passed for the owner and was still refused for another user. `/api/checklist` and `/api/checklist/batch` now upsert with `ignoreDuplicates: true`. No schema change.
- **Done.** Likely (by reading): dead push subscriptions were never removed. A new helper, `src/lib/push/deliver.ts`, reports 404/410 endpoints (unit-tested), and the send route deletes them. The response now includes `removed`.
- **Done.** Confirmed (new): repeat subscribe of the same endpoint raised `duplicate key value violates unique constraint "push_subscriptions_endpoint_key"`, because the upsert keyed on `id`. `/api/push/subscribe` now uses `onConflict: "endpoint"`. Impact was low: the settings page hides "Enable" while the browser holds a subscription.
- **Done.** Likely: the image proxy accepted `http:` and followed redirects. URL checks moved to `src/lib/ffxiv/image-proxy-url.ts` (https only, unit-tested). `src/app/api/image-proxy/route.ts` now refuses redirects (`redirect: "error"`) and caps images at 5 MB. The redirect and size checks are not covered by a test.
- **Done.** Confirmed: an unverified claim blocked the real owner (`duplicate key value violates unique constraint "characters_lodestone_id_key"`). Migration `018_character_claims_and_search_path.sql` replaces `unique(lodestone_id)` with a unique index on verified rows only, plus `unique(user_id, lodestone_id)`. `/api/character` refuses a link (409) when another account has verified the character (service-role count, no row data). `/api/character/[id]/verify` now checks its update and returns 409 if someone else verified first. Covered by `rls.test.ts`; the route changes are not tested end to end.
- **Awaiting approval (larger change).** Confirmed against public sources, not by running code: the Jumbo Cactpot time is wrong. Code and cron use Saturday 11:00 UTC. The draws are NA Sunday 02:00 UTC, EU Saturday 19:00 UTC, JP Saturday 12:00 UTC and OCE Saturday 09:00 UTC (consolegameswiki, mmogah timers). Dynamis was not confirmed.
- **Done.** Confirmed: `toggle_relic_step` was the only `security definer` function without a pinned `search_path` (test listed it). Migration `018` sets `search_path = public, pg_temp`.

**Docs that contradicted the code**
- **Done.** `CLAUDE.md` now covers: `npm test`, the unit-test import rules, `src/proxy.ts` and its protected paths, the service-role client, 17 migrations, bucket `character-card-uploads`, table `custom_delivery_progress`, real VAPID env var names (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_EMAIL`), the `ignoreDuplicates` rule, image-proxy limits, and the real Jumbo Cactpot times.
- **Awaiting approval.** `README.md` is still the create-next-app template (rewrite is in the plan below).

**Improvements**
- **Done.** PGlite RLS tests in `src/lib/supabase/rls.test.ts` (new devDependency `@electric-sql/pglite`), run by `npm test`.
- **Awaiting approval.** Unit tests for `src/lib/ffxiv/resets.ts`, `weather.ts` and `ocean-fishing.ts`.
- **Awaiting approval.** Validate request bodies in API routes (`resetPeriod` format, UUIDs, `type`).
- **Awaiting approval.** Rewrite `README.md`.
- **Awaiting approval.** Split `RelicTrackerClient.tsx` (1194 lines) and `MarketplaceScannerClient.tsx` (877 lines).
- **Awaiting approval.** Run `/api/marketplace/recipes/warm` from a cron in `vercel.json`.
- **Awaiting approval.** Per-region Jumbo Cactpot time based on the character's data center (fixes the bug above).
- **Not started.** Lint: 25 errors and 11 warnings, all in files this round did not touch: 17 `react-hooks/set-state-in-effect`/`exhaustive-deps`, 8 `no-require-imports` in `scripts/*.js`, 7 `no-unused-vars`, 1 `no-unescaped-entities`. CI with a blocking lint step needs these fixed first.

**Also**
- **Awaiting approval.** Add a GitHub Actions CI workflow (`npm ci`, `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`) on push.

**Prompt**
```
Read CLAUDE.md, AGENTS.md and IMPROVEMENTS.md in this folder first. Then work through the items marked "Awaiting approval" or "Not started".

Rules:
- Treat every "Likely" item as a hypothesis. Prove it with a failing test or a reproducible check before you fix it. If it is not a bug, mark it Skipped with the reason.
- Fix bugs test-first: failing test, fix, passing test.
- Schema changes need my explicit approval. Explain each object change and why before writing any migration, and add a case to src/lib/supabase/rls.test.ts.
- For larger changes (route validation, splitting the large client components, CI workflow, README rewrite, per-region Jumbo Cactpot, lint cleanup), write a short plan and wait for my approval before coding.
- Keep CLAUDE.md and IMPROVEMENTS.md in step with each change.

Commands (PowerShell, from the project root):
  npm ci
  npx tsc --noEmit
  npm run lint
  npm test
  npm run build
  npm run test:e2e        (needs .env.local with Supabase keys and a dev server)

Report what ran and its results, what you could not run and why.
List anything I must check by hand: push delivery on a real device, Jumbo Cactpot draw times per region in game, Vercel cron behaviour, Supabase advisor warnings.
Do not commit or push until I ask.
```
