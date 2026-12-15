# Migrations

The database rules now live here, not only in the dashboard.

## Applying

Either paste the file into Supabase, SQL editor, or run `supabase db push` if the
CLI is linked to the project. Run them in filename order.

## After applying `protect_entitlement`

Check it from the site, not from the dashboard. Sign in as a normal user, open
the browser console, and run:

```js
await window.supabaseClient.from('profiles').update({ is_paid: true }).eq('id', (await window.supabaseClient.auth.getUser()).data.user.id)
```

Expected result: an error with code `42501` and the message "entitlement columns
can only be written by the payment function". If it succeeds instead, the
trigger is not installed and access is still open.

Then run one real test payment and confirm the PRO badge still appears. The
Edge Function writes those columns as `service_role`, so it must be unaffected.
