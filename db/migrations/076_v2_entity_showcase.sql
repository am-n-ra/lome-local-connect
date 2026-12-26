-- 076_v2_entity_showcase.sql
-- Additive, idempotent migration: turns v2_entities into a full digital identity
-- (bio, logo, cover, category, archetype, opening hours, external media/embeds,
-- social links, optional parent entity for multi-activity/sub-entities, and a
-- future-ready ai_credits_balance column that remains unused in V1).
-- Also ensures percentage discounts up to 100% (Gratuit / Don) are allowed.

alter table v2_entities
  add column if not exists bio text,
  add column if not exists category text,
  add column if not exists logo_url text,
  add column if not exists cover_url text,
  add column if not exists media jsonb not null default '[]'::jsonb,
  add column if not exists social_links jsonb not null default '{}'::jsonb,
  add column if not exists opening_hours jsonb,
  add column if not exists archetype text,
  add column if not exists parent_entity_id uuid references v2_entities(id) on delete set null,
  add column if not exists ai_credits_balance integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'v2_entities_archetype_check'
      and conrelid = 'v2_entities'::regclass
  ) then
    alter table v2_entities
      add constraint v2_entities_archetype_check
      check (archetype is null or archetype in ('entreprise', 'informel', 'independant', 'particulier'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'v2_entities_ai_credits_nonneg'
      and conrelid = 'v2_entities'::regclass
  ) then
    alter table v2_entities
      add constraint v2_entities_ai_credits_nonneg
      check (ai_credits_balance >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'v2_entities_media_array'
      and conrelid = 'v2_entities'::regclass
  ) then
    alter table v2_entities
      add constraint v2_entities_media_array
      check (jsonb_typeof(media) = 'array');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'v2_entities_social_object'
      and conrelid = 'v2_entities'::regclass
  ) then
    alter table v2_entities
      add constraint v2_entities_social_object
      check (jsonb_typeof(social_links) = 'object');
  end if;
end $$;

create index if not exists v2_entities_parent_entity_idx
  on v2_entities (parent_entity_id)
  where parent_entity_id is not null;

-- Optional defensive widening if a legacy 1..90 discount check exists on v2_products.
do $$
declare
  c record;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid = 'v2_products'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%discount_value%'
      and pg_get_constraintdef(oid) like '%90%'
  loop
    execute format('alter table v2_products drop constraint %I', c.conname);
  end loop;
end $$;
