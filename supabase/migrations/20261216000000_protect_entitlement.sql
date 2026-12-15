-- Protect the paid columns on public.profiles.
--
-- Until now this rule existed only inside the Supabase dashboard, so nobody
-- could review it, diff it or restore it. It lives here so it is version
-- controlled with the rest of the app.
--
-- Apply with:  supabase db push        (or paste into the SQL editor)
--
-- READ THIS FIRST: the DO block below drops every existing policy on
-- public.profiles and public.payments. Policies are combined with OR, so one
-- old permissive policy would defeat everything that follows. If you have
-- policies on these tables that you intend to keep, delete that block and
-- reconcile by hand instead.

alter table public.profiles enable row level security;

do $$
declare pol record;
begin
  for pol in select policyname from pg_policies
             where schemaname = 'public' and tablename = 'profiles' loop
    execute format('drop policy %I on public.profiles', pol.policyname);
  end loop;

  for pol in select policyname from pg_policies
             where schemaname = 'public' and tablename = 'payments' loop
    execute format('drop policy %I on public.payments', pol.policyname);
  end loop;
end $$;

-- A signed-in user may read their own profile, create it once, and update it.
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy profiles_insert_own on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- RLS decides which rows a user may touch, not which columns. The entitlement
-- columns therefore get a trigger: only the payment function, which runs as
-- service_role, may change them.
create or replace function public.guard_entitlement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user = 'service_role' then
    return new;
  end if;

  if new.is_paid               is distinct from old.is_paid
     or new.paid_until         is distinct from old.paid_until
     or new.razorpay_payment_id is distinct from old.razorpay_payment_id
     or new.razorpay_order_id  is distinct from old.razorpay_order_id then
    raise exception 'entitlement columns can only be written by the payment function'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists guard_entitlement_before_update on public.profiles;
create trigger guard_entitlement_before_update
  before update on public.profiles
  for each row execute function public.guard_entitlement();

-- payments is a book-keeping table. No client reads it or writes it: RLS on with
-- no policies denies every anon and authenticated request, and the service role
-- bypasses RLS.
alter table public.payments enable row level security;
