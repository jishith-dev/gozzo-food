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

exports.sheetNewOrder = onDocumentCreated(
  {document: "orders/{id}", secrets: [SHEET_URL, SHEET_TOKEN]},
  async (event) => {
    const o = event.data.data();
    const loc = o.location || {};
    const km = loc.distanceKm;
    await sheetPost({
      orderId: event.params.id,
      name: o.name,
      phone: o.phone,
      address: `${o.address}, ${o.place}`,
      place: o.place,
      note: o.note || "",
      payment: "COD",
      hotel: o.hotelName,
      userType: o.userType,
      items: (o.items || []).map((i) => `${i.name} × ${i.qty} (${inr(i.price * i.qty)})`).join(" | "),
      subtotal: inr(o.subtotal ?? o.total),
      deliveryCharge: o.deliveryCharge,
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

const {onCall, HttpsError} = require("firebase-functions/v2/https");

exports.guestTopic = onCall({region: "asia-south1"}, async (request) => {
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
      });
      guests = true;
    } catch (e) {
      console.error("guest topic", e);
    }
  }
  return {sent, devices: tokens.length, guests};
});