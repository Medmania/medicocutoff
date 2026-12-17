-- Rate limit for creating Razorpay orders.
--
-- verify-payment has no limit on create_order: a signed-in user (or anyone
-- holding a stolen session token) can create unlimited Razorpay orders. The
-- function reads this table to cap attempts per user per minute.

create table if not exists public.order_attempts (
  id         bigserial primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists order_attempts_user_time_idx
  on public.order_attempts (user_id, created_at desc);

-- Service role only: no policies, so no client can read or write this table.
alter table public.order_attempts enable row level security;
