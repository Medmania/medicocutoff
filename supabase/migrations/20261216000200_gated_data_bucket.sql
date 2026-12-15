-- Private storage for the cutoff rounds that are part of paid access.
--
-- The bucket is created private and gets no storage policies, so no client can
-- read it. Only the cutoff-data Edge Function, which runs as service_role,
-- serves these files, and only after it has checked the caller's paid_until.
--
-- Upload the files with:  node tools/upload-gated-data.mjs

insert into storage.buckets (id, name, public, file_size_limit)
values ('cutoff-data', 'cutoff-data', false, 52428800)
on conflict (id) do update set public = false;
