// Supabase Edge Function: verify-payment
//
// Owns the entitlement. The browser can no longer write is_paid / paid_until,
// so access is granted here, after Razorpay's signature checks out.
//
//   action: "create_order"  -> creates a Razorpay order server-side (amount fixed here)
//   action: "verify"        -> checks the HMAC signature, then grants 6 months
//
// Deploy:  supabase functions deploy verify-payment
// Secrets: supabase secrets set RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=...
//          (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected automatically)

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const AMOUNT_PAISE = 2000; // ₹20
const ACCESS_MONTHS = 6;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, reason: "method not allowed" }, 405);

  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!keyId || !keySecret || !serviceKey || !supabaseUrl) {
    console.error("missing environment secrets");
    return json({ ok: false, reason: "server not configured" }, 500);
  }

  // Who is calling? Authenticate the user's JWT before doing anything paid.
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error: userError } = await userClient.auth.getUser();
  if (userError || !user) return json({ ok: false, reason: "not signed in" }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, reason: "invalid body" }, 400);
  }

  // ---------------------------------------------------------------- create order
  if (body.action === "create_order") {
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Basic " + btoa(`${keyId}:${keySecret}`),
      },
      body: JSON.stringify({
        amount: AMOUNT_PAISE,
        currency: "INR",
        receipt: `u_${user.id.slice(0, 8)}_${Date.now()}`,
        notes: { user_id: user.id, product: "cutoff_6_months" },
      }),
    });
    if (!res.ok) {
      console.error("razorpay order failed", res.status, await res.text());
      return json({ ok: false, reason: "could not create order" }, 502);
    }
    const order = await res.json();
    return json({ ok: true, order_id: order.id, amount: order.amount, currency: order.currency });
  }

  // ---------------------------------------------------------------- verify payment
  if (body.action === "verify") {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return json({ ok: false, reason: "missing payment fields" }, 400);
    }

    const expected = await hmacHex(keySecret, `${razorpay_order_id}|${razorpay_payment_id}`);
    if (!sameHex(expected, razorpay_signature)) {
      console.warn("signature mismatch", { user: user.id, razorpay_order_id });
      return json({ ok: false, reason: "signature mismatch" }, 400);
    }

    // Make sure this order really is this user's, and check it with Razorpay directly.
    const orderRes = await fetch(`https://api.razorpay.com/v1/orders/${razorpay_order_id}`, {
      headers: { Authorization: "Basic " + btoa(`${keyId}:${keySecret}`) },
    });
    if (!orderRes.ok) return json({ ok: false, reason: "order lookup failed" }, 502);
    const order = await orderRes.json();
    if (order.notes?.user_id !== user.id) return json({ ok: false, reason: "order belongs to another user" }, 403);
    if (Number(order.amount) !== AMOUNT_PAISE) return json({ ok: false, reason: "unexpected amount" }, 400);

    const paidUntil = new Date();
    paidUntil.setMonth(paidUntil.getMonth() + ACCESS_MONTHS);

    // Older profiles tables are missing some of these columns. Write the full
    // row first, then fall back rather than failing after the customer has paid.
    const full = {
      id: user.id,
      is_paid: true,
      paid_until: paidUntil.toISOString(),
      razorpay_order_id,
      razorpay_payment_id,
      updated_at: new Date().toISOString(),
    };
    let { error: profileError } = await admin.from("profiles").upsert(full, { onConflict: "id" });

    if (profileError) {
      console.warn("full profile write failed, retrying without optional columns", profileError.message);
      const withoutOrder = { id: user.id, is_paid: true, paid_until: paidUntil.toISOString(), razorpay_payment_id, updated_at: new Date().toISOString() };
      ({ error: profileError } = await admin.from("profiles").upsert(withoutOrder, { onConflict: "id" }));
    }
    if (profileError) {
      console.warn("retrying with is_paid only", profileError.message);
      const minimal = { id: user.id, is_paid: true, updated_at: new Date().toISOString() };
      ({ error: profileError } = await admin.from("profiles").upsert(minimal, { onConflict: "id" }));
    }
    if (profileError) {
      console.error("profile update failed", profileError);
      return json({ ok: false, reason: "could not grant access" }, 500);
    }

    await admin.from("payments").upsert({
      razorpay_payment_id,
      razorpay_order_id,
      user_id: user.id,
      amount: order.amount,
      currency: order.currency ?? "INR",
      status: "captured",
    }, { onConflict: "razorpay_payment_id" });

    return json({ ok: true, paid_until: paidUntil.toISOString() });
  }

  return json({ ok: false, reason: "unknown action" }, 400);
});
