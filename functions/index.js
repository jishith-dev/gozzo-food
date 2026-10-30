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
