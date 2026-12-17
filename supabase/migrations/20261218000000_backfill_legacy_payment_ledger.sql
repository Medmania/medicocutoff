-- Applied to the live project on 2026-12-18.
--
-- Six customers paid before the payments ledger existed: their access is
-- correct, but the database could not prove the payment. The owner confirmed
-- each paid Rs 20 (2000 paise), the price at the time.
--
-- The payment date is not stored, so it is derived from paid_until: access runs
-- for 12 months from payment, so the payment landed 12 months before it.
insert into public.payments (razorpay_payment_id, razorpay_order_id, user_id, amount, currency, status, created_at)
select p.razorpay_payment_id,
       null,
       p.id,
       2000,
       'INR',
       'captured',
       coalesce(p.paid_until, now()) - interval '12 months'
from public.profiles p
where p.is_paid
  and p.razorpay_payment_id is not null
  and not exists (
    select 1 from public.payments pay where pay.razorpay_payment_id = p.razorpay_payment_id
  )
on conflict (razorpay_payment_id) do nothing;

-- Not backfilled: one paid profile has no razorpay_payment_id at all
-- (apkmiia0@gmail.com, paid until 2027-06-15). A payment id cannot be invented,
-- so that account needs the owner to say whether it was a real payment or a
-- manual grant before anything is written for it.
