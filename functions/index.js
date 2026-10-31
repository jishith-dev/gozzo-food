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
