-- Applied to the live project on 2026-12-17.
--
-- The two trigger functions are SECURITY DEFINER and Postgres grants EXECUTE to
-- PUBLIC by default, so both were reachable at /rest/v1/rpc. Triggers fire as
-- the table owner and never needed the grant.
revoke execute on function public.handle_new_user() from public;
revoke execute on function public.protect_entitlement() from public;
grant execute on function public.handle_new_user() to service_role;
grant execute on function public.protect_entitlement() to service_role;

-- profiles carried two identical SELECT policies for signed-in users.
drop policy if exists "Users can view own profile" on public.profiles;
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

-- The insert policy stays, but evaluates auth.uid() once per statement.
drop policy if exists "Users can insert own profile" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

-- The payment function writes razorpay_order_id on its first upsert, but the
-- column never existed, so every grant made a failed write before falling back.
alter table public.profiles add column if not exists razorpay_order_id text;

-- payments was only indexed by payment id; the ledger is read by user.
create index if not exists payments_user_idx on public.payments (user_id, created_at desc);
