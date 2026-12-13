-- Entitlement lockdown
--
-- Before this migration the browser could write its own is_paid / paid_until
-- (the site did exactly that after Razorpay checkout), so anyone could unlock
-- the paid view for free with one request.
--
-- After this migration:
--   * clients may SELECT their own profile row and nothing else
--   * no client may INSERT, UPDATE or DELETE a profile row
--   * entitlement columns are refused by a trigger as a second line of defence
--   * only the verify-payment Edge Function (service_role) can grant access
--
-- Run once:  supabase db push   (or paste into the SQL editor)

-- ---------------------------------------------------------------- profiles
alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id);

-- Any older permissive policies must go, or they would still allow writes.
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "profiles_delete_own" on public.profiles;

revoke insert, update, delete on public.profiles from anon, authenticated;
revoke update (is_paid, paid_until, razorpay_payment_id, razorpay_order_id)
  on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

-- Belt and braces: even if a policy is added back later, these columns stay shut.
create or replace function public.protect_entitlement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('request.jwt.claim.role', true) is distinct from 'service_role' then
    if new.is_paid is distinct from old.is_paid
       or new.paid_until is distinct from old.paid_until
       or new.razorpay_payment_id is distinct from old.razorpay_payment_id
       or new.razorpay_order_id is distinct from old.razorpay_order_id then
      raise exception 'Entitlement columns can only be changed by the payment function';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_entitlement_before_update on public.profiles;
create trigger protect_entitlement_before_update
  before update on public.profiles
  for each row execute function public.protect_entitlement();

-- ---------------------------------------------------------------- payments ledger
create table if not exists public.payments (
  razorpay_payment_id text primary key,
  razorpay_order_id   text,
  user_id             uuid references auth.users (id) on delete set null,
  amount              integer not null,
  currency            text not null default 'INR',
  status              text not null default 'captured',
  created_at          timestamptz not null default now()
);

alter table public.payments enable row level security;

drop policy if exists "payments_select_own" on public.payments;
create policy "payments_select_own"
  on public.payments for select
  to authenticated
  using (auth.uid() = user_id);

revoke insert, update, delete on public.payments from anon, authenticated;

create index if not exists payments_user_id_idx on public.payments (user_id);
