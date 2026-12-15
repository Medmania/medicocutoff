# Payment setup

Access is granted only by the `verify-payment` Edge Function, after Razorpay's
signature checks out. The browser cannot write `is_paid` (see
`migrations/20261214000000_protect_entitlement.sql`, applied 15 Dec 2026).

## Deploy the function

Dashboard → Edge Functions → **Deploy a new function** → name it exactly
`verify-payment` → paste `functions/verify-payment/index.ts` → Deploy.

Then Edge Functions → **Secrets**, add:

| Name | Value |
|---|---|
| `RAZORPAY_KEY_ID` | `rzp_live_...` |
| `RAZORPAY_KEY_SECRET` | from Razorpay → Account & Settings → API Keys |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected
by Supabase — do not set them yourself.

## Verify

1. Sign in on the site, press **Unlock ₹20**.
2. The Razorpay window should open with UPI / cards.
3. Pay ₹20 with an account you control.
4. The PRO badge should appear and the full list unlock.
5. `payments` should hold one row for the payment id.

If step 1 says "Payments are not available right now", the function is not
deployed or the secrets are missing — the site fails closed on purpose.

## Not built yet

A Razorpay webhook (`payment.captured`) so a payment that completes with the
tab closed still unlocks access. Needs a webhook secret from the Razorpay
dashboard.
