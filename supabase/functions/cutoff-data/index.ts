// Supabase Edge Function: cutoff-data
//
// Serves the gated cutoff files (2025 onwards) to paid users only.
//
//   GET ?file=NEETPG_2025_ROUND1.json
//     -> 200 the JSON array
//     -> 400 a bad name, or a year that is not gated
//     -> 401 not signed in
//     -> 402 signed in, but no active access
//
// The files live in the private `cutoff-data` bucket. The bucket has no storage
// policies, so nothing can read it directly; this function is the only way in.
// Everything up to 2024 stays a plain static file on the site, so free users and
// search engines keep working without an account.

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const BUCKET = "cutoff-data";
const GATED_FROM_YEAR = 2025;
const ALLOWED = /^(NEETPG|NEETUG|INICET)_(\d{4})_[A-Z0-9_]+\.json$/;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Projects on the newer key system expose the keys as JSON dictionaries and
// leave the legacy single-key variables unset. Same fallback as verify-payment.
function jsonKey(name: string): string | undefined {
  try {
    const raw = Deno.env.get(name);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    return parsed.default ?? Object.values(parsed)[0] as string;
  } catch { return undefined; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET") return json({ ok: false, reason: "method not allowed" }, 405);

  const file = new URL(req.url).searchParams.get("file") ?? "";
  const match = ALLOWED.exec(file);
  if (!match) return json({ ok: false, reason: "bad file name" }, 400);
  if (Number(match[2]) < GATED_FROM_YEAR) return json({ ok: false, reason: "not a gated file" }, 400);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || jsonKey("SUPABASE_SECRET_KEYS");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || jsonKey("SUPABASE_PUBLISHABLE_KEYS");

  if (!supabaseUrl || !serviceKey || !anonKey) {
    console.error("cutoff-data is missing environment secrets");
    return json({ ok: false, reason: "server not configured" }, 500);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error: userError } = await userClient.auth.getUser();
  if (userError || !user) return json({ ok: false, reason: "not signed in" }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: profile } = await admin
    .from("profiles")
    .select("is_paid, paid_until")
    .eq("id", user.id)
    .maybeSingle();

  // paid_until is the truth: a stale is_paid flag cannot keep access alive.
  const until = profile?.paid_until ? new Date(profile.paid_until) : null;
  const active = Boolean(profile?.is_paid && until && until > new Date());
  if (!active) return json({ ok: false, reason: "membership required" }, 402);

  const { data: blob, error } = await admin.storage.from(BUCKET).download(file);
  if (error || !blob) {
    console.error("could not read gated file", file, error?.message);
    return json({ ok: false, reason: "file unavailable" }, 502);
  }

  return new Response(blob, {
    headers: {
      ...CORS,
      "Content-Type": "application/json",
      // Private, so no shared cache keeps a copy of paid data.
      "Cache-Control": "private, max-age=300",
    },
  });
});
