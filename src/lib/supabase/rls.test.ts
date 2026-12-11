import { before, describe, it } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { PGlite } from "@electric-sql/pglite"

// Applies every migration in supabase/migrations to an in-memory Postgres
// (PGlite) and checks the row-level-security behaviour the API routes rely on.
//
// This is not Supabase: the `auth` and `storage` schemas below are minimal
// stand-ins, and roles are switched with SET ROLE plus a JWT-claims setting,
// which is how Supabase's own auth.uid()/auth.role() read the caller.

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../supabase/migrations/", import.meta.url))

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.role() returns text language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user::text) $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;

  create schema storage;
  create table storage.buckets (
    id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select string_to_array(name, '/') $$;
`

const A = "00000000-0000-0000-0000-00000000000a"
const B = "00000000-0000-0000-0000-00000000000b"
const CHAR_A = "22222222-2222-2222-2222-222222222222"

type Role = "anon" | "authenticated" | "service_role"
type Outcome = { rows: Record<string, unknown>[] } | { error: string }

let db: PGlite

/** Runs one statement as the given role and user, returning rows or the error message. */
async function as(role: Role, userId: string | null, sql: string): Promise<Outcome> {
  await db.exec(`
    reset role;
    select set_config('request.jwt.claim.sub', '${userId ?? ""}', false);
    select set_config('request.jwt.claim.role', '${role}', false);
    set role ${role};
  `)
  try {
    return { rows: (await db.query<Record<string, unknown>>(sql)).rows }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  } finally {
    await db.exec("reset role;")
  }
}

function rowsOf(outcome: Outcome): Record<string, unknown>[] {
  if ("error" in outcome) assert.fail(`expected rows, got error: ${outcome.error}`)
  return outcome.rows
}

function errorOf(outcome: Outcome): string {
  if (!("error" in outcome)) assert.fail(`expected an error, got ${outcome.rows.length} row(s)`)
  return outcome.error
}

before(async () => {
  db = new PGlite()
  await db.exec(SUPABASE_STUB)
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()
  for (const file of files) {
    // pgcrypto is not bundled with PGlite; gen_random_uuid() is core Postgres anyway.
    const sql = readFileSync(MIGRATIONS_DIR + file, "utf8").replace(/create extension[^;]*;/gi, "")
    try {
      await db.exec(sql)
    } catch (err) {
      throw new Error(`migration ${file} failed: ${err instanceof Error ? err.message : err}`)
    }
  }
  await db.exec(`
    insert into auth.users values ('${A}'), ('${B}');
    insert into public.characters (id, user_id, lodestone_id, name, server, verified)
      values ('${CHAR_A}', '${A}', 1001, 'A', 'S', true);
    insert into public.notification_preferences (user_id, mini_cactpot) values ('${A}', true);
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
      values ('${A}', 'https://push.example/1', 'k', 'a');
  `)
})

describe("push reminders (/api/push/send)", () => {
  it("are invisible to the anon role, so the cron route must use the service role", async () => {
    assert.deepEqual(rowsOf(await as("anon", null, "select user_id from public.notification_preferences")), [])
    assert.deepEqual(rowsOf(await as("anon", null, "select endpoint from public.push_subscriptions")), [])
    const prefs = rowsOf(await as("service_role", null, "select user_id from public.notification_preferences where mini_cactpot"))
    assert.deepEqual(prefs, [{ user_id: A }])
  })
})

describe("push subscribe (/api/push/subscribe)", () => {
  const upsert = (p256dh: string) => `
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
    values ('${A}', 'https://push.example/repeat', '${p256dh}', 'a')
    on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth
    returning p256dh`

  it("can repeat for the same endpoint when the conflict target is endpoint", async () => {
    rowsOf(await as("authenticated", A, upsert("first")))
    assert.deepEqual(rowsOf(await as("authenticated", A, upsert("second"))), [{ p256dh: "second" }])
  })
})

describe("checklist completion (/api/checklist)", () => {
  const complete = (onConflict: string) => `
    insert into public.checklist_state (character_id, item_id, completed_at, reset_period)
    select '${CHAR_A}', id, now(), '2026-12-11' from public.checklist_items order by id limit 1
    on conflict (character_id, item_id, reset_period) ${onConflict}`

  it("re-completing with DO NOTHING succeeds for the owner", async () => {
    rowsOf(await as("authenticated", A, complete("do nothing")))
    rowsOf(await as("authenticated", A, complete("do nothing")))
  })

  it("a real upsert of an existing row fails, because there is no UPDATE policy", async () => {
    const message = errorOf(await as("authenticated", A, complete("do update set completed_at = excluded.completed_at")))
    assert.match(message, /row-level security/)
  })

  it("another user cannot complete items for someone else's character", async () => {
    assert.match(errorOf(await as("authenticated", B, complete("do nothing"))), /row-level security/)
  })
})

describe("character claims (/api/character, /api/character/[id]/verify)", () => {
  const link = (userId: string, lodestoneId: number) => `
    insert into public.characters (user_id, lodestone_id, name, server)
    values ('${userId}', ${lodestoneId}, 'X', 'S') returning id`

  it("an unverified claim by one user does not block another user's claim", async () => {
    rowsOf(await as("authenticated", B, link(B, 2002)))
    rowsOf(await as("authenticated", A, link(A, 2002)))
  })

  it("only one user can verify a given Lodestone character", async () => {
    rowsOf(await as("authenticated", A, `update public.characters set verified = true where user_id = '${A}' and lodestone_id = 2002`))
    const message = errorOf(
      await as("authenticated", B, `update public.characters set verified = true where user_id = '${B}' and lodestone_id = 2002`)
    )
    assert.match(message, /duplicate key/)
  })

  it("a claim on an already verified character is still allowed, and cannot be verified", async () => {
    rowsOf(await as("authenticated", B, link(B, 1001)))
    const message = errorOf(
      await as("authenticated", B, `update public.characters set verified = true where user_id = '${B}' and lodestone_id = 1001`)
    )
    assert.match(message, /duplicate key/)
  })

  it("one user cannot link the same Lodestone character twice", async () => {
    rowsOf(await as("authenticated", B, link(B, 3003)))
    assert.match(errorOf(await as("authenticated", B, link(B, 3003))), /duplicate key/)
  })
})

describe("security definer functions", () => {
  it("all pin search_path", async () => {
    const { rows } = await db.query<{ proname: string }>(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)
    assert.deepEqual(rows.map((r) => r.proname), [])
  })
})
