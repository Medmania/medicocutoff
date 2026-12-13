# Payment setup (one-time)

The ₹20 unlock used to be granted by the browser, so anyone could unlock it for
free. Access is now granted by the `verify-payment` Edge Function after Razorpay's
signature checks out, and the browser can no longer write `is_paid`.

**Until you deploy these two things, the payment button will fail with "Could not
start the payment."** That is deliberate: it fails closed rather than granting
free access.

## 1. Deploy the function

```bash
npm install -g supabase          # if you do not have the CLI
supabase login
supabase link --project-ref udwlruggphsrauusyauc

supabase secrets set \
  RAZORPAY_KEY_ID=rzp_live_xxx \
  RAZORPAY_KEY_SECRET=your_secret_key

supabase functions deploy verify-payment
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected by
Supabase; you do not set those yourself.

## 2. Lock the profiles table

Run `supabase/migrations/20261214000000_protect_entitlement.sql` — either with
`supabase db push`, or paste it into the Supabase SQL editor.

It makes the table read-only for clients, blocks writes to `is_paid` and
`paid_until` at trigger level, and creates a `payments` ledger that only the
function writes to.

## 3. Check it

1. Sign in on the site, open any cutoff list, press the ₹20 button.
2. Pay (₹20 real money — use a UPI account you control).
3. The badge should appear and the full list should unlock.
4. In the browser console, try `supabaseClient.from('profiles').update({is_paid:true})`
   — it must fail.

## Webhook (recommended next step)

Payments that succeed while the tab is closed never reach the function. Add a
Razorpay webhook (`payment.captured`) pointing at the same function with a
`webhook` action that verifies `X-Razorpay-Signature` and grants access there too.
Not built yet — say the word.
