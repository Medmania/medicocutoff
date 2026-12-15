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

## Webhook (payments that finish with the tab closed)

Razorpay Dashboard -> Account & Settings -> Webhooks -> Add New Webhook:

| Field | Value |
|---|---|
| Webhook URL | `https://udwlruggphsrauusyauc.supabase.co/functions/v1/verify-payment` |
| Secret | generate one, keep it |
| Active events | `payment.captured` |

Then add it to Supabase -> Edge Functions -> Secrets as `RAZORPAY_WEBHOOK_SECRET`.
The function verifies `X-Razorpay-Signature` over the raw body before granting.

**JWT verification must be off** for the function, or both the webhook and the
signed-in calls are rejected at the gateway with 401.

---

# Gated rounds (2025 onwards)

Search, filters, sorting and the first 50 rows are free. The **2025 and 2026
rounds** are part of paid access; **2021 to 2024** stay free and public.

The free years remain ordinary static JSON files, so search engines and users
without an account keep working. The paid years are no longer published with the
site: they live in a private Supabase Storage bucket and are served by the
`cutoff-data` Edge Function, which checks `paid_until` before it answers.

## One-time setup

1. **Create the bucket.** Run `migrations/20261216000200_gated_data_bucket.sql`
   in the SQL editor. It creates a private bucket named `cutoff-data` with no
   storage policies, so nothing can read it directly.

2. **Upload the files.** From the repo root, with the service key in the
   environment only:

   ```
   SUPABASE_URL=https://udwlruggphsrauusyauc.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY=eyJ... \
   node tools/upload-gated-data.mjs
   ```

   The script picks up every `NEETPG_/NEETUG_/INICET_` file from 2025 onwards
   and prints what it uploaded. Re-run it whenever a new round is added.

3. **Deploy the function.** Dashboard → Edge Functions → Deploy a new function →
   name it exactly `cutoff-data` → paste
   `functions/cutoff-data/index.ts` → Deploy. It uses the same injected secrets
   as `verify-payment`; nothing extra to set.

4. **Confirm the publish step excludes the files.** `deploy-pages.yml` already
   excludes `NEETPG_202[56]*`, `NEETUG_202[56]*` and `INICET_202[56]*` from the
   published folder. They stay in the repository because the build tools and the
   college pages still read them.

## How to test

- Signed out, pick a 2025 or 2026 round: the table shows an amber banner asking
  you to sign in, and the 2021 to 2024 rounds still work.
- Signed in without paying: the banner offers Unlock instead.
- After paying: the banner clears and the gated rounds load on their own.

## What this does not do

The 224 prerendered college pages still show 2025 and 2026 cutoffs, because they
are the pages search engines index. Someone determined could rebuild the dataset
from them. What the paywall now protects is the searchable, filterable full list
— not the secrecy of every number. Trimming the college pages to 2024 and older
would close that gap, at the cost of the pages' current SEO value.
