-- 1. Character claims.
--
-- unique(lodestone_id) let anyone block a character from its real owner: an
-- unverified link took the Lodestone ID, and the owner then got a unique
-- violation for good. Now any number of users may hold an *unverified* claim,
-- but only one row per Lodestone ID can be verified. Verification proves
-- ownership (the code must be in the Lodestone bio), so that is the row that
-- should be unique.
alter table public.characters drop constraint characters_lodestone_id_key;

create unique index characters_verified_lodestone_id_key
  on public.characters (lodestone_id)
  where verified;

-- One user still cannot link the same character twice.
alter table public.characters
  add constraint characters_user_lodestone_id_key unique (user_id, lodestone_id);

-- 2. Pin search_path on the security definer function from migration 011, as
-- migration 015 already does for acquire_marketplace_lease. Without it, the
-- unqualified table names in the body resolve through the caller's search_path.
alter function public.toggle_relic_step(uuid, text, text, text, text, boolean)
  set search_path = public, pg_temp;
