// Supabase Edge Function: verify-payment
//
// Owns the entitlement. The browser cannot write is_paid / paid_until, so access
// is granted here, either after Razorpay's signature checks out (checkout flow)
// or when Razorpay calls us with a verified webhook (tab closed / UPI app).
//
//   { action: "create_order" } -> creates the Razorpay order, amount fixed here
//   { action: "verify" }       -> verifies the HMAC, then grants 12 months
//   webhook                    -> payment.captured, verified with the webhook secret

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-razorpay-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const AMOUNT_PAISE = 1900; // ₹19, charged once a year
const ACCESS_MONTHS = 12;

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

// btoa() throws on anything outside Latin-1, and a secret pasted from a phone
// keyboard can carry a curly quote or a non-breaking space. Encode the bytes
// properly and drop anything that is not printable ASCII.
function basicAuth(id: string, secret: string): string {
  const bytes = new TextEncoder().encode(`${id}:${secret}`);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return "Basic " + btoa(binary);
}

function asciiOnly(v: string | undefined): string | undefined {
  if (!v) return v;
  const cleaned = v.replace(/[^\x20-\x7E]/g, "").trim();
  if (cleaned !== v.trim()) console.warn("secret contained non-ASCII characters; stripped");
  return cleaned;
}

// create_order had no limit: one signed-in user could create unlimited Razorpay
// orders, and any site could drive the function with a stolen session token.
const ORDER_WINDOW_SECONDS = 60;
const MAX_ORDERS_PER_WINDOW = 3;

// Returns true when this user has asked for too many orders in the window.
// Fails open: a broken counter must never stop a genuine buyer from paying.
async function tooManyOrders(admin: any, userId: string): Promise<boolean> {
  const since = new Date(Date.now() - ORDER_WINDOW_SECONDS * 1000).toISOString();
  const { count, error } = await admin
    .from("order_attempts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);

  if (error) {
    console.error("rate limit check failed", error.message);
    return false;
  }
  if ((count ?? 0) >= MAX_ORDERS_PER_WINDOW) return true;

  const { error: insertError } = await admin.from("order_attempts").insert({ user_id: userId });
  if (insertError) console.error("could not record order attempt", insertError.message);
  return false;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Shared by the checkout flow and the webhook.
//
// Idempotent on the Razorpay payment id. Razorpay retries a webhook it did not
// receive a 2xx for, and the checkout handler and the webhook can both fire for
// the same payment. Whichever arrives first records the payment; a later call
// finds that row and returns without extending access a second time.
async function grant(admin: any, userId: string, paymentId: string, orderId: string, amount: number, currency: string) {
  // Record the payment first: it is the idempotency key, and it must exist
  // before access is handed out.
  const { error: recordError } = await admin.from("payments").insert({
    razorpay_payment_id: paymentId, razorpay_order_id: orderId, user_id: userId,
    amount, currency, status: "captured",
  });

  if (recordError) {
    if (recordError.code === "23505") {
      // Unique violation: this payment was already granted. A webhook retry, or
      // the checkout flow arriving after the webhook. Do not extend again.
      const { data } = await admin.from("profiles").select("paid_until").eq("id", userId).maybeSingle();
      console.log("duplicate grant ignored", { userId, paymentId });
      return { ok: true, already_granted: true, paid_until: data?.paid_until ?? null };
    }
    return { ok: false, reason: "could not record payment", detail: recordError.message };
  }

  // Extend from the later of now and any access the user still has, so a real
  // second purchase adds a year instead of overwriting the remainder.
  const { data: current } = await admin.from("profiles").select("paid_until").eq("id", userId).maybeSingle();
  const base = current?.paid_until && new Date(current.paid_until) > new Date()
    ? new Date(current.paid_until)
    : new Date();
  const paidUntil = new Date(base);
  paidUntil.setMonth(paidUntil.getMonth() + ACCESS_MONTHS);

  // Older profiles tables miss some columns - retry rather than fail after payment.
  let { error } = await admin.from("profiles").upsert({
    id: userId, is_paid: true, paid_until: paidUntil.toISOString(),
    razorpay_order_id: orderId, razorpay_payment_id: paymentId, updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (error) {
    ({ error } = await admin.from("profiles").upsert({
      id: userId, is_paid: true, paid_until: paidUntil.toISOString(),
      razorpay_payment_id: paymentId, updated_at: new Date().toISOString(),
    }, { onConflict: "id" }));
  }
  if (error) {
    ({ error } = await admin.from("profiles").upsert({
      id: userId, is_paid: true, updated_at: new Date().toISOString(),
    }, { onConflict: "id" }));
  }
  if (error) {
    // The money is recorded but access was not granted. Log loudly: the row is
    // there so support can fix the account by hand.
    console.error("payment recorded but grant failed", { userId, paymentId, error: error.message });
    return { ok: false, reason: "could not grant access", detail: error.message };
  }

  return { ok: true, paid_until: paidUntil.toISOString() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, reason: "method not allowed" }, 405);

  const keyId = asciiOnly(Deno.env.get("RAZORPAY_KEY_ID"));
  const keySecret = asciiOnly(Deno.env.get("RAZORPAY_KEY_SECRET"));
  const supabaseUrl = Deno.env.get("SUPABASE_URL");

  // Projects on the newer key system expose the keys as JSON dictionaries
  // (SUPABASE_SECRET_KEYS / SUPABASE_PUBLISHABLE_KEYS) and leave the legacy
  // single-key variables unset - which made every call return 500.
  function jsonKey(name: string): string | undefined {
    try {
      const raw = Deno.env.get(name);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw);
      return parsed.default ?? Object.values(parsed)[0] as string;
    } catch { return undefined; }
  }
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || jsonKey("SUPABASE_SECRET_KEYS");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || jsonKey("SUPABASE_PUBLISHABLE_KEYS");

  const missing = Object.entries({
    RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret,
    SUPABASE_URL: supabaseUrl, service_key: serviceKey, anon_key: anonKey,
  }).filter(([, v]) => !v).map(([k]) => k);

  if (missing.length) {
    console.error("missing environment secrets: " + missing.join(", "));
    return json({ ok: false, reason: "server not configured: " + missing.join(", ") }, 500);
  }

  const admin = createClient(supabaseUrl!, serviceKey!, { auth: { persistSession: false } });
  const rawBody = await req.text();
  let body: Record<string, any> = {};
  try { body = JSON.parse(rawBody); } catch { body = {}; }

  // ------------------------------------------------------------ webhook
  const signatureHeader = req.headers.get("x-razorpay-signature");
  if (signatureHeader) {
    const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
    if (!webhookSecret) {
      console.error("webhook arrived but RAZORPAY_WEBHOOK_SECRET is not set");
      return json({ ok: false, reason: "webhook not configured" }, 503);
    }
    const expected = await hmacHex(webhookSecret, rawBody);
    if (!sameHex(expected, signatureHeader)) {
      console.warn("webhook signature mismatch");
      return json({ ok: false, reason: "signature mismatch" }, 400);
    }

    const event = body.event;
    const payment = body.payload?.payment?.entity;
    if (!payment) return json({ ok: true, ignored: "no payment entity" });
    if (event !== "payment.captured" && event !== "order.paid") {
      return json({ ok: true, ignored: event });
    }

    const orderId = payment.order_id;
    if (!orderId) return json({ ok: true, ignored: "no order id" });

    const orderRes = await fetch(`https://api.razorpay.com/v1/orders/${orderId}`, {
      headers: { Authorization: basicAuth(keyId!, keySecret!) },
    });
    if (!orderRes.ok) return json({ ok: false, reason: "order lookup failed" }, 502);
    const order = await orderRes.json();

    const userId = order.notes?.user_id;
    if (!userId) return json({ ok: true, ignored: "order has no user" });
    if (Number(order.amount) !== AMOUNT_PAISE) return json({ ok: false, reason: "unexpected amount" }, 400);

    const result = await grant(admin, userId, payment.id, orderId, Number(order.amount), order.currency ?? "INR");
    console.log("webhook granted", { userId, paymentId: payment.id, ok: result.ok });
    return json(result, result.ok ? 200 : 500);
  }

  // ------------------------------------------------------------ signed-in calls
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(supabaseUrl!, anonKey!,
    { global: { headers: { Authorization: authHeader } } });
  const { data: { user }, error: userError } = await userClient.auth.getUser();
  if (userError || !user) {
    console.warn("not signed in", userError?.message);
    return json({ ok: false, reason: "not signed in" }, 401);
  }

  if (body.action === "create_order") {
    if (await tooManyOrders(admin, user.id)) {
      console.warn("create_order rate limited", { user: user.id });
      return json({ ok: false, reason: "too many attempts, wait a minute and try again" }, 429);
    }

    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: basicAuth(keyId!, keySecret!) },
      body: JSON.stringify({
        amount: AMOUNT_PAISE, currency: "INR",
        receipt: `u_${user.id.slice(0, 8)}_${Date.now()}`,
        notes: { user_id: user.id, product: "cutoff_12_months" },
      }),
    });
    if (!res.ok) {
      console.error("razorpay order failed", res.status, await res.text());
      return json({ ok: false, reason: "could not create order" }, 502);
    }
    const order = await res.json();
    return json({ ok: true, order_id: order.id, amount: order.amount, currency: order.currency });
  }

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

    const orderRes = await fetch(`https://api.razorpay.com/v1/orders/${razorpay_order_id}`, {
      headers: { Authorization: basicAuth(keyId!, keySecret!) },
    });
    if (!orderRes.ok) return json({ ok: false, reason: "order lookup failed" }, 502);
    const order = await orderRes.json();
    if (order.notes?.user_id !== user.id) return json({ ok: false, reason: "order belongs to another user" }, 403);
    if (Number(order.amount) !== AMOUNT_PAISE) return json({ ok: false, reason: "unexpected amount" }, 400);

    const result = await grant(admin, user.id, razorpay_payment_id, razorpay_order_id,
      Number(order.amount), order.currency ?? "INR");
    return json(result, result.ok ? 200 : 500);
  }

  return json({ ok: false, reason: "unknown action" }, 400);
});
