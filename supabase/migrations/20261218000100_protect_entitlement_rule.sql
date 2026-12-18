-- The paid-access rule, version controlled.
--
-- PR #7 proposed this migration, but its trigger checked `current_user =
-- 'service_role'` inside a SECURITY DEFINER function - where current_user is the
-- function owner, never the caller - so it would have rejected the payment
-- function's own writes and broken checkout. This file records the rule that is
-- actually live, which identifies the service role by the absence of an end user.
--
-- Deliberately NOT included: dropping every existing policy on profiles and
-- payments first. If the recreate fails halfway the table is left unprotected,
-- and it silently discards the narrower policies already in place.

alter table public.profiles enable row level security;

-- A signed-in user may read their own profile. One policy, not two: duplicate
-- permissive policies for the same action are evaluated on every row.
drop policy if exists "Users can view own profile" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

-- They may create their own row once; the trigger below forces the entitlement
-- columns to their defaults, so a self-made profile cannot arrive paid.
drop policy if exists "Users can insert own profile" on public.profiles;
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

-- RLS decides rows, not columns. Only the payment function, which runs with no
-- end user attached, may change what a profile is entitled to.
create or replace function public.protect_entitlement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare old_j jsonb; new_j jsonb; k text;
begin
  -- The service key has no end user attached; a signed-in visitor always does.
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    return jsonb_populate_record(new, jsonb_build_object(
      'is_paid', false, 'paid_until', null,
      'razorpay_payment_id', null, 'razorpay_order_id', null));
  end if;

  old_j := to_jsonb(old);
  new_j := to_jsonb(new);
  foreach k in array array['is_paid','paid_until','razorpay_payment_id','razorpay_order_id'] loop
    if new_j ? k and old_j ? k and new_j->>k is distinct from old_j->>k then
      raise exception 'Entitlement columns can only be changed by the payment function';
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists protect_entitlement_before_insert on public.profiles;
create trigger protect_entitlement_before_insert
  before insert on public.profiles
  for each row execute function public.protect_entitlement();

drop trigger if exists protect_entitlement_before_update on public.profiles;
create trigger protect_entitlement_before_update
  before update on public.profiles
  for each row execute function public.protect_entitlement();

-- Trigger functions are SECURITY DEFINER and Postgres grants EXECUTE to PUBLIC by
-- default, so both were reachable at /rest/v1/rpc. Triggers fire as the owner and
-- do not need the grant.
revoke execute on function public.protect_entitlement() from public;
revoke execute on function public.handle_new_user() from public;
grant execute on function public.protect_entitlement() to service_role;
grant execute on function public.handle_new_user() to service_role;

-- payments is book-keeping: RLS on, no policies, so no client can read or write it.
alter table public.payments enable row level security;
