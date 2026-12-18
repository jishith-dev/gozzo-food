const {onDocumentCreated, onDocumentUpdated} = require("firebase-functions/v2/firestore");
const {setGlobalOptions} = require("firebase-functions");
const {initializeApp} = require("firebase-admin/app");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {getMessaging} = require("firebase-admin/messaging");

initializeApp();
const db = getFirestore();
setGlobalOptions({maxInstances: 10});

async function push(uids, title, body) {
  const list = [];
  for (const uid of [...new Set(uids.filter(Boolean))]) {
    const s = await db.doc(`users/${uid}`).get();
    (s.data()?.fcmTokens || []).forEach((t) => list.push({uid, t}));
  }
  if (!list.length) return;
  const res = await getMessaging().sendEachForMulticast({
    tokens: list.map((x) => x.t),
    data: {title, body},
    webpush: {headers: {Urgency: "high", TTL: "120"}},
    android: {priority: "high", ttl: 120000, notification: {title, body}},
  });
  const dead = [];
  res.responses.forEach((r, i) => {
    const c = r.error?.code || "";
    if (!r.success && (c.includes("not-registered") || c.includes("invalid-argument"))) dead.push(list[i]);
  });
  await Promise.all(dead.map((x) =>
    db.doc(`users/${x.uid}`).update({fcmTokens: FieldValue.arrayRemove(x.t)})));
}

exports.notifyNewOrder = onDocumentCreated("orders/{id}", async (event) => {
  const o = event.data.data();
  const h = await db.doc(`hotels/${o.hotelId}`).get();
  const admins = await db.collection("users").where("role", "==", "admin").get();
  await push(
    [h.data()?.ownerUid, ...admins.docs.map((d) => d.id)],
    "New order",
    `${o.name} · ₹${o.total} · ${o.hotelName}`,
  );
});

exports.notifyRider = onDocumentUpdated("orders/{id}", async (event) => {
  const b = event.data.before.data();
  const a = event.data.after.data();

  if (a.riderId && a.riderId !== b.riderId) {
    await push([a.riderId], "New delivery", `${a.hotelName} → ${a.place || ""}`);
  }

  if (a.status === "preparing" && b.status !== "preparing") {
    const admins = await db.collection("users").where("role", "==", "admin").get();
    await push(
      admins.docs.map((d) => d.id),
      "Order preparing",
      `${a.hotelName} · ${a.name} · ₹${a.total}`,
    );
  }
});

exports.syncFoodApproval = onDocumentCreated("foods/{id}", async (event) => {
  const food = event.data.data();
  const h = await db.doc(`hotels/${food.hotelId}`).get();
  const approved = h.exists && h.data().approved === true;
  if (food.hotelApproved !== approved) {
    return event.data.ref.update({hotelApproved: approved});
  }
});

exports.syncHotelApproval = onDocumentUpdated("hotels/{id}", async (event) => {
  const b = event.data.before.data().approved === true;
  const a = event.data.after.data().approved === true;
  if (a === b) return;
  const snap = await db.collection("foods").where("hotelId", "==", event.params.id).get();
  const batch = db.batch();
  snap.forEach((d) => batch.update(d.ref, {hotelApproved: a}));
  await batch.commit();
});

const {defineSecret} = require("firebase-functions/params");
const SHEET_URL = defineSecret("SHEET_URL");
const SHEET_TOKEN = defineSecret("SHEET_TOKEN");
const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

async function sheetPost(payload) {
  try {
    const res = await fetch(SHEET_URL.value(), {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({...payload, token: SHEET_TOKEN.value()}),
    });
    if (!res.ok) console.error("sheet post failed", res.status);
  } catch (e) {
    console.error("sheet post error", e);
  }
}

const safe = (v) => { const s = String(v ?? ""); return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; };

exports.sheetNewOrder = onDocumentCreated(
  {document: "orders/{id}", secrets: [SHEET_URL, SHEET_TOKEN]},
  async (event) => {
    const o = event.data.data();
    const loc = o.location || {};
    const km = loc.distanceKm;
    await sheetPost({
      orderId: event.params.id,
      name: safe(o.name),
      phone: safe(o.phone),
      address: safe(`${o.address}, ${o.place}`),
      place: safe(o.place),
      note: safe(o.note || ""),
      payment: "COD",
      hotel: safe(o.hotelName),
      userType: o.userType,
      items: (o.items || []).map((i) => `${i.name} × ${i.qty} (${inr(i.price * i.qty)})`).join(" | "),
      subtotal: inr(o.subtotal ?? o.total),
      deliveryCharge: o.deliveryCharge,
      tip: o.tip || 0,
      deliveryDistanceKm: o.deliveryDistanceKm,
      total: inr(o.total),
      locationStatus: loc.status === "out" ? `Outside area (${km} km)` : loc.status === "in" ? `In area (${km} km)` : "Unknown",
      mapLink: loc.lat == null ? "" : `https://maps.google.com/?q=${loc.lat},${loc.lng}`,
      timestamp: new Date().toLocaleString("en-IN", {timeZone: "Asia/Kolkata"}),
    });
  });

exports.sheetChargeUpdate = onDocumentUpdated(
  {document: "orders/{id}", secrets: [SHEET_URL, SHEET_TOKEN]},
  async (event) => {
    const b = event.data.before.data();
    const a = event.data.after.data();
    if (a.deliveryCharge === b.deliveryCharge && a.total === b.total) return;
    await sheetPost({
      orderId: event.params.id,
      deliveryCharge: a.deliveryCharge,
      subtotal: inr(a.subtotal ?? 0),
      total: inr(a.total),
    });
  });

  exports.sheetPaymentUpdate = onDocumentUpdated(
  {document: "orders/{id}", secrets: [SHEET_URL, SHEET_TOKEN]},
  async (event) => {
    const b = event.data.before.data();
    const a = event.data.after.data();
    if (a.status !== "delivered" || b.status === "delivered") return;
    await sheetPost({
      orderId: event.params.id,
      payment: a.paymentMethod === "upi" ? "UPI" : "COD",
    });
  });

const {onCall, HttpsError} = require("firebase-functions/v2/https");

const {createHash} = require("crypto");

async function hit(key, max, windowMs) {
  const ref = db.doc(`rl/${key}`);
  await db.runTransaction(async (t) => {
    const s = await t.get(ref);
    const now = Date.now();
    const x = s.exists ? s.data() : null;
    if (!x || now - x.start >= windowMs) {
      t.set(ref, {start: now, n: 1});
      return;
    }
    if (x.n >= max) throw new HttpsError("resource-exhausted", "Too many orders. Try again in a while");
    t.update(ref, {n: x.n + 1});
  });
}

exports.guestTopic = onCall({region: "asia-south1", enforceAppCheck: true}, async (request) => {
  const token = String(request.data?.token || "");
  if (token.length < 100 || token.length > 400) {
    throw new HttpsError("invalid-argument", "Bad token");
  }
  const m = getMessaging();
  if (request.data?.subscribe === false) {
    await m.unsubscribeFromTopic(token, "guests");
  } else {
    await m.subscribeToTopic(token, "guests");
  }
  return {ok: true};
});

function baseCharge(h, lat, lng) {
  const p = [h, h.location, h.coordinates, h.geo, h.position]
    .find((x) => x && (x.lat ?? x.latitude) != null && (x.lng ?? x.lon ?? x.longitude) != null);
  if (!p || lat == null || lng == null) return {charge: 35, km: null};
  const a = Number(p.lat ?? p.latitude);
  const b = Number(p.lng ?? p.lon ?? p.longitude);
  const rad = (x) => x * Math.PI / 180;
  const v = Math.sin(rad(lat - a) / 2) ** 2 +
    Math.cos(rad(a)) * Math.cos(rad(lat)) * Math.sin(rad(lng - b) / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(v)) * 1.3;
  if (!Number.isFinite(km)) return {charge: 35, km: null};
  const tier = [[1, 15], [3, 35], [6, 59]].find(([max]) => km <= max);
  return {charge: tier ? tier[1] : 69, km: +km.toFixed(2)};
}

exports.placeOrder = onCall({region: "asia-south1", enforceAppCheck: true}, async (request) => {
  const MAX_ITEMS = 10;
  const d = request.data || {};
  const bad = (m) => { throw new HttpsError("invalid-argument", m); };
  const str = (v, min, max, m) => {
    const s = String(v ?? "").trim();
    if (s.length < min || s.length > max) bad(m);
    return s;
  };
  const num = (v) => (Number.isFinite(v) ? v : null);

  const name = str(d.name, 1, 100, "Enter your name");
    const typed = str(d.phone, 10, 20, "Enter a valid phone number").replace(/[\s-]/g, "");
  const pm = /^(?:\+?91)?([6-9]\d{9})$/.exec(typed);
  if (!pm) bad("Enter a valid phone number");
  let phone = `+91${pm[1]}`;
  const place = str(d.place, 0, 100, "Place is too long");
  const address = str(d.address, 1, 500, "Address is too long (max 500 characters)");
  const note = str(d.note, 0, 300, "Note is too long (max 300 characters)");

  let userId = null; let userType = "guest";
  if (request.auth) {
    const t = request.auth.token;
    if (t.firebase?.sign_in_provider !== "phone" || !/^\+91[6-9]\d{9}$/.test(t.phone_number || "")) {
      throw new HttpsError("permission-denied", "Sign in with your phone number");
    }
    const u = (await db.doc(`users/${request.auth.uid}`).get()).data();
    if (!u || u.role !== "user") throw new HttpsError("permission-denied", "Account not ready, sign in again");
    if (u.blocked || u.deleted) throw new HttpsError("permission-denied", "This account is blocked");
    userId = request.auth.uid;
    phone = t.phone_number;
    userType = "user";
  }
  const bl = await db.collection("users").where("phone", "==", phone).where("blocked", "==", true).limit(1).get();
  if (!bl.empty) throw new HttpsError("permission-denied", "This account is blocked");

  const hotelId = String(d.hotelId || "");
  if (!hotelId) bad("Hotel not found");
  const hs = await db.doc(`hotels/${hotelId}`).get();
  if (!hs.exists) bad("Hotel not found");
  const h = hs.data();
  if (h.approved !== true || h.isOpen === false) {
    throw new HttpsError("failed-precondition", `${h.name} is closed right now`);
  }

  const cart = Array.isArray(d.items) ? d.items : [];
  if (!cart.length || cart.length > MAX_ITEMS) bad(`You can order up to ${MAX_ITEMS} different items`);
  const lines = new Map();
  for (const i of cart) {
    const qty = Number(i?.qty);
    if (!i?.id || !Number.isInteger(qty) || qty < 1 || qty > 20) bad("Invalid item quantity");
    const id = String(i.id);
    const variant = i.variant ? String(i.variant) : "";
    const key = `${id}|${variant}`;
    lines.set(key, {id, variant, qty: (lines.get(key)?.qty || 0) + qty});
  }
  const ids = [...new Set([...lines.values()].map((l) => l.id))];
  const snaps = await db.getAll(...ids.map((id) => db.doc(`foods/${id}`)));
  const foods = new Map(snaps.map((s) => [s.id, s]));
  const items = [];
  let subtotal = 0;
  for (const l of lines.values()) {
    const s = foods.get(l.id);
    if (!s || !s.exists || s.data().hotelId !== hotelId) bad("An item is no longer available");
    const f = s.data();
    if (f.inStock !== true) throw new HttpsError("failed-precondition", `${f.name} is sold out`);
    let name = f.name;
    let price = f.price;
    if (Array.isArray(f.variants) && f.variants.length) {
      const v = f.variants.find((x) => x.name === l.variant);
      if (!v) bad(`${f.name} changed, please add it again`);
      name = `${f.name} (${v.name})`;
      price = v.price;
    } else if (l.variant) {
      bad(`${f.name} changed, please add it again`);
    }
    items.push({id: l.id, name, price, qty: l.qty, ...(l.variant ? {variant: l.variant} : {})});
    subtotal += price * l.qty;
  }

  const tip = Number(d.tip ?? 0);
  if (!Number.isInteger(tip) || tip < 0 || tip > 500) bad("Invalid tip");

  const loc = d.location || {};
  const location = {
    status: ["idle", "in", "out", "denied"].includes(loc.status) ? loc.status : "idle",
    distanceKm: num(loc.distanceKm), lat: num(loc.lat), lng: num(loc.lng), confirmed: loc.confirmed === true,
  };

  if (location.lat == null || location.lng == null) bad("Please pin your location on the map");
  const r = (x) => x * Math.PI / 180;
  const z = Math.sin(r(location.lat - 11.891671) / 2) ** 2 +
  Math.cos(r(11.891671)) * Math.cos(r(location.lat)) * Math.sin(r(location.lng - 75.469713) / 2) ** 2;
  if (12742 * Math.asin(Math.sqrt(z)) > 6) bad("Sorry, we deliver only within 6 km of Chakkarakkal");

  const base = baseCharge(h, location.lat, location.lng);
  const sent = Number(d.deliveryCharge);
  if (sent !== base.charge && sent !== 0) {
    throw new HttpsError("failed-precondition", "Delivery charge changed. Please check and order again");
  }

  const ipKey = createHash("sha256").update(request.rawRequest?.ip || "x").digest("hex").slice(0, 32);
  if (userId) {
    await hit(`o_u_${userId}`, 4, 3600000);
  } else {
    await hit(`o_g_${ipKey}`, 3, 3600000);
    await hit(`o_gp_${phone}`, 3, 3600000);
  }
  
  const ref = db.collection("orders").doc();
  const claim = db.doc(`freeDelivery/${phone}`);

  await db.runTransaction(async (t) => {
    let used = false;
    if (userId) {
      const c = await t.get(claim);
      const mine = await t.get(db.collection("orders").where("userId", "==", userId));
      used = mine.docs.some((x) => x.data().status !== "cancelled");
      if (!used && c.exists) {
        const o = await t.get(db.doc(`orders/${c.data().orderId}`));
        used = o.exists && o.data().status !== "cancelled";
      }
    }
    const free = !!userId && !used && base.km != null && base.charge > 0 && base.charge < 60;
    const deliveryCharge = free ? 0 : base.charge;
    if (Number(d.deliveryCharge) !== deliveryCharge) {
      throw new HttpsError("failed-precondition", "Delivery charge changed. Please check and order again", {offerUsed: used});
    }
    const total = subtotal + deliveryCharge + tip;
    if (total <= 0 || total > 200000) bad("Invalid order total");

    t.set(ref, {
      name, phone, place, address, note, payment: "COD",
      userId, userType, phoneVerified: userId !== null,
      hotelId, hotelName: h.name,
      items, subtotal, deliveryCharge, tip, deliveryDistanceKm: base.km, total,
      firstFree: free,
      status: "placed", location,
      createdAt: FieldValue.serverTimestamp(),
    });
    if (free) t.set(claim, {orderId: ref.id});
  });
  return {id: ref.id};
});

exports.broadcast = onCall({region: "asia-south1"}, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required");
  const me = await db.doc(`users/${uid}`).get();
  if (me.data()?.role !== "admin") throw new HttpsError("permission-denied", "Admins only");

  const title = String(request.data?.title || "").trim().slice(0, 65);
  const body = String(request.data?.body || "").trim().slice(0, 240);
  const audience = request.data?.audience;
  const roles = {all: null, customers: "user", partners: "hotel", riders: "rider", guests: "guests"};
  if (!title || !body) throw new HttpsError("invalid-argument", "Title and message are required");
  if (!Object.hasOwn(roles, audience)) throw new HttpsError("invalid-argument", "Bad audience");

  const meta = db.doc("meta/broadcast");
  const last = (await meta.get()).data()?.at?.toMillis?.() || 0;
  if (Date.now() - last < 30000) throw new HttpsError("resource-exhausted", "Wait 30 seconds between broadcasts");
  await meta.set({at: FieldValue.serverTimestamp(), by: uid, title, audience});

  const owners = new Map();
  if (audience !== "guests") {
    const role = roles[audience];
    const snap = role ?
      await db.collection("users").where("role", "==", role).get() :
      await db.collection("users").get();
    snap.forEach((d) => {
      const u = d.data();
      if (u.blocked || u.deleted) return;
      (u.fcmTokens || []).forEach((t) => owners.set(t, d.id));
    });
  }
  const tokens = [...owners.keys()];

  let sent = 0;
  for (let i = 0; i < tokens.length; i += 500) {
    const chunk = tokens.slice(i, i + 500);
    const res = await getMessaging().sendEachForMulticast({
      tokens: chunk,
      data: {title, body},
      webpush: {headers: {Urgency: "high", TTL: "3600"}},
      android: {priority: "high", ttl: 3600000, notification: {title, body}},
    });
    sent += res.successCount;
    const dead = [];
    res.responses.forEach((r, j) => {
      const c = r.error?.code || "";
      if (!r.success && (c.includes("not-registered") || c.includes("invalid-argument"))) dead.push(chunk[j]);
    });
    await Promise.all(dead.map((t) =>
      db.doc(`users/${owners.get(t)}`).update({fcmTokens: FieldValue.arrayRemove(t)})));
  }

  let guests = false;
  if (["all", "customers", "guests"].includes(audience)) {
    try {
      await getMessaging().send({
        topic: "guests",
        data: {title, body},
        webpush: {headers: {Urgency: "high", TTL: "3600"}},
        android: {priority: "high", ttl: 3600000, notification: {title, body}},
      });
      guests = true;
    } catch (e) {
      console.error("guest topic", e);
    }
  }
  return {sent, devices: tokens.length, guests};
});