# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

```bash
npm run dev          # Turbopack dev server
npm run build        # Production build (runs tsc + next build)
npm run lint         # ESLint
npm test             # Unit tests (node:test, src/**/*.test.ts)
npm run test:e2e     # Playwright E2E tests (headless)
npm run test:e2e:ui  # Playwright with interactive UI
npx playwright test --grep "test name"  # Run a single E2E test by name
npx tsc --noEmit     # Type-check only, no emit
```

Unit tests use Node's built-in `node:test` with native type stripping (`npm test`); relative imports in tested files need explicit `.ts` extensions and must not use the `@/` alias. `src/lib/supabase/rls.test.ts` applies every migration to an in-memory Postgres (PGlite, with stub `auth`/`storage` schemas) and checks the RLS behaviour the routes rely on; add a case there when a migration or policy changes. Playwright E2E needs a dev server and Supabase keys. Always run `npx tsc --noEmit` after edits to confirm clean types before reporting done.

## Architecture

**Framework:** Next.js 16 App Router with React 19. `page.tsx` files are async server components; interactive pages delegate to a co-located `*Client.tsx` file that carries `"use client"`. Never add `"use client"` to a `page.tsx`.

**Styling:** Tailwind CSS v4 + shadcn/ui components (in `src/components/ui/`). Exception: `src/components/CharacterCard.tsx` uses only inline styles — Tailwind classes are unreliable inside html-to-image canvas captures.

**Auth + DB:** Supabase (PostgreSQL + Auth + Storage). Two clients:
- `src/lib/supabase/server.ts` — async, uses `next/headers` cookies. Use in server components and API routes.
- `src/lib/supabase/client.ts` — browser client for client components.
- `src/lib/supabase/service.ts` — service-role client (bypasses RLS). Server-only. Used by marketplace scans and push sends, where there is no user session.

The Next.js 16 proxy at `src/proxy.ts` (formerly middleware) protects `/character/*`, `/settings` and `/marketplace` — redirects unauthenticated users to `/auth/login?redirectTo=...`.

## Data Flow Patterns

**Checklist state** is keyed by `reset_period`: a date string (`YYYY-MM-DD`) for dailies, or the ISO date of the last Tuesday reset for weeklies. Logic lives in `src/lib/ffxiv/resets.ts`. The API at `/api/checklist` reads/writes `checklist_state` rows; `/api/checklist/batch` handles bulk toggle. `checklist_state` has no UPDATE policy, so completing uses `upsert(..., { ignoreDuplicates: true })` (ON CONFLICT DO NOTHING); a plain upsert of an existing row fails RLS.

**Beast tribe progress** is stored per-character in `beast_tribe_progress` (migration 003). The grid component (`BeastTribeGrid.tsx`) takes initial data from a server component and manages optimistic updates client-side.

**Lodestone scraping** (`src/lib/ffxiv/lodestone-card.ts`) uses `cheerio` — server-only. Never import this file from a client component. Shared constants (job roles, display order) live in `src/lib/ffxiv/ffxiv-jobs.ts` which is client-safe. The scraper fetches four pages in parallel: main profile, `/class_job/`, `/mount/`, `/minion/`. Scraped data is cached as JSONB in `character_card_settings.lodestone_data` with a 24-hour TTL.

**Portrait uploads** use Supabase Storage (bucket `character-card-uploads`). The client crops an image via `PortraitCropModal.tsx`, POSTs to `/api/character/[id]/card-portrait`, which uploads to storage and writes the public URL to `character_card_settings.custom_portrait_url`. Storage CDN URLs (`*.supabase.co`) are listed in `next.config.ts` `remotePatterns` but do NOT go through the image proxy.

**Image proxy** at `/api/image-proxy` proxies Lodestone CDN images (`img2.finalfantasyxiv.com`, `img.finalfantasyxiv.com`, `lds-img.finalfantasyxiv.com`) with `Access-Control-Allow-Origin: *` — required because html-to-image uses canvas which blocks cross-origin images. It accepts only `https:` URLs, refuses redirects and caps responses at 5 MB. Any new Lodestone hostname must be added to both the allowlist in `src/lib/ffxiv/image-proxy-url.ts` and `next.config.ts` `remotePatterns`. Supabase Storage URLs do not need the proxy.

**Character card export** uses `html-to-image` `toPng` at 2× pixel ratio (produces 1800×1000px). The card component is fixed at 900×500px and scaled to the viewport using a `ResizeObserver` in `CardGeneratorClient.tsx`.

## Database Schema (Supabase)

Migrations in `supabase/migrations/`:
- `001` — `characters`, `checklist_items`, `checklist_state`, `push_subscriptions`, `notification_preferences` + RLS
- `002` — seeds checklist items (seeded data lives in `src/lib/ffxiv/checklist.ts`)
- `003` — `beast_tribe_progress` table
- `004` — deduplication of roulette checklist items
- `005` — `custom_delivery_progress` table
- `006` — `character_card_settings` table (card accent color, toggle flags, cached Lodestone JSONB, custom portrait URL)
- `007` — Supabase Storage bucket `character-card-uploads` (public) for custom portrait uploads, with RLS
- `008` — opens `checklist_items` to anonymous reads (required for guest/unauthenticated dashboard view)
- `009`, `010` — `relic_progress`, `relic_materials` (relic tracker)
- `011` — `toggle_relic_step` function (atomic relic step toggle)
- `012` — cleanup of old armor `job_key` rows
- `013` — relic progress toggle on the character card
- `014` — `marketplace_scans`, `item_catalog` (Marketplace Scanner)
- `015` — opportunity engines; writes to `marketplace_scans`/`item_catalog` limited to the service role; `acquire_marketplace_lease` function
- `016` — `recipe_cache` (crafting profit)
- `017` — vendor item columns (vendor arbitrage)
- `018` — character claims: drops `unique(lodestone_id)`; only one *verified* row per Lodestone ID (partial unique index) and `unique(user_id, lodestone_id)`; pins `search_path` on `toggle_relic_step`

**RLS pattern:** `character_card_settings` and similar tables use a `user_id uuid` column with `user_id = auth.uid()` for RLS. Subquery-based RLS (`character_id IN (SELECT id FROM characters WHERE user_id = auth.uid())`) can silently fail in Supabase — avoid it for insert/upsert policies. Always include `user_id: user.id` in upsert payloads for tables that use direct-column RLS.

## FFXIV-Specific Notes

- **Eorzea time**: 1 Eorzea hour = 175 real seconds. Weather changes every 23m 20s (8 Eorzea hours). Weather is deterministic from wall-clock time — see `src/lib/ffxiv/weather.ts`.
- **Resets**: Daily at 15:00 UTC, weekly Tuesday 08:00 UTC, Jumbo Cactpot draw differs by region: NA Sunday 02:00 UTC, EU Saturday 19:00 UTC, JP Saturday 12:00 UTC, OCE Saturday 09:00 UTC. `getNextJumboReset` and the `jumbo_cactpot` cron still use Saturday 11:00 UTC, which matches none of these (see IMPROVEMENTS.md).
- **Character verification**: User adds a generated code to their Lodestone bio; app fetches their profile via XIVAPI v2 and checks `Bio` contains the code. Several users may hold unverified claims on one character; linking is refused (409) once another account has verified it, and verification returns 409 if someone else verified first.
- **Beast tribe spoilers**: Tribes have an `expansion` field; `src/lib/spoiler.ts` and `SpoilerContext` filter what's shown based on user's spoiler settings.
- **Push notifications**: Vercel cron jobs (`vercel.json`) hit `/api/push/send?type=...` on schedule. The route reads all users' preferences with the service-role client and deletes subscriptions the push service reports as gone (404/410). VAPID keys and Supabase service role key are Vercel env vars.

## Environment Variables

Required in `.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY      # push sends and marketplace scans (server-only)
NEXT_PUBLIC_VAPID_PUBLIC_KEY
VAPID_PRIVATE_KEY
VAPID_EMAIL                    # contact address for VAPID (mailto: is added in code)
CRON_SECRET                    # authenticates cron calls to /api/push/send and /api/marketplace/recipes/warm
```
