# Gated 2025 and 2026 rounds

Infrastructure is in place. Two steps remain, and both need the service key,
which is not available to the assistant:

## Done

- Private bucket `cutoff-data` created (not public, 50 MB file limit).
- Edge function `cutoff-data` deployed and ACTIVE. It refuses a bad name, a
  year below 2025, a signed-out caller (401), and a signed-in caller without
  current access (402), then streams the file from the bucket.

## Remaining

1. **Upload the files** — from the repo root, with the key only in the
   environment:

   ```
   SUPABASE_URL=https://udwlruggphsrauusyauc.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY=eyJ... \
   node tools/upload-gated-data.mjs
   ```

2. **Then** merge the client half of PR #10 and let the deploy workflow exclude
   `NEETPG_202[56]*`, `NEETUG_202[56]*` and `INICET_202[56]*` from the published
   folder. Doing either before step 1 removes those rounds from the site
   entirely.

## One thing PR #10 does not account for

`college_data/*.json` is generated from every cutoff file and served statically.
Each college's file contains its 2025 and 2026 rows, so a student could read the
gated rounds from a college page without signing in. Before the gate goes live,
`tools/build-college-data.js` must skip files from 2025 onwards (or those
colleges' files must be gated too), or the gate leaks through the side door.
