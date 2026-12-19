-- Who may look at every account and hand out access. Applied 2026-12-19.
--
-- A separate table rather than a flag on profiles: a flag would sit in a row the
-- account can update, and the guard trigger only covers the entitlement columns.
-- RLS on, no policies, so only the service role - the admin-users function - can
-- read or write it.
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);

alter table public.admins enable row level security;

-- Chosen by user id, not email: an email can be changed by whoever controls it.
insert into public.admins (user_id, note) values
  ('2f8e1b94-115f-4d91-ae7c-8a8a7044d6d2', 'owner'),
  ('2b9a006e-25e0-4186-887b-2502b34e7283', 'owner - phone')
on conflict (user_id) do nothing;

create or replace function public.is_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (select 1 from public.admins where user_id = uid); $$;

revoke execute on function public.is_admin(uuid) from public;
grant execute on function public.is_admin(uuid) to service_role;

-- To remove an admin: delete from public.admins where user_id = '<id>';
