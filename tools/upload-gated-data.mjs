// Uploads the gated cutoff files (2025 onwards) to the private Supabase bucket.
//
// Run once from the repo root, and again whenever a new round is published:
//
//   SUPABASE_URL=https://xxxx.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=eyJ... \
//   node tools/upload-gated-data.mjs
//
// The service key is read from the environment only: never paste it into this
// file, and never commit it. The bucket must exist first (see
// supabase/migrations/20261216000200_gated_data_bucket.sql).

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const URL_BASE = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = "cutoff-data";
const GATED_FROM_YEAR = 2025;
const PATTERN = /^(NEETPG|NEETUG|INICET)_(\d{4})_[A-Z0-9_]+\.json$/;

if (!URL_BASE || !KEY) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}

const files = (await readdir(".")).filter((f) => {
  const m = PATTERN.exec(f);
  return m && Number(m[2]) >= GATED_FROM_YEAR;
});

if (!files.length) {
  console.error("No gated files found in the current folder.");
  process.exit(1);
}

let ok = 0;
for (const file of files) {
  const body = await readFile(path.join(".", file));
  const res = await fetch(`${URL_BASE}/storage/v1/object/${BUCKET}/${file}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      "x-upsert": "true",
    },
    body,
  });
  if (res.ok) {
    ok += 1;
    console.log(`uploaded ${file}`);
  } else {
    console.error(`FAILED ${file}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}

console.log(`\n${ok} of ${files.length} files uploaded to the private ${BUCKET} bucket.`);
