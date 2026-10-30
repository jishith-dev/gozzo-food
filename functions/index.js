const {onDocumentCreated, onDocumentUpdated} = require("firebase-functions/v2/firestore");
const {initializeApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");

initializeApp();
const db = getFirestore();

/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

const {setGlobalOptions} = require("firebase-functions");
const {onRequest} = require("firebase-functions/https");
const logger = require("firebase-functions/logger");

// For cost control, you can set the maximum number of containers that can be
// running at the same time. This helps mitigate the impact of unexpected
// traffic spikes by instead downgrading performance. This limit is a
// per-function limit. You can override the limit for each function using the
// `maxInstances` option in the function's options, e.g.
// `onRequest({ maxInstances: 5 }, (req, res) => { ... })`.
// NOTE: setGlobalOptions does not apply to functions using the v1 API. V1
// functions should each use functions.runWith({ maxInstances: 10 }) instead.
// In the v1 API, each function can only serve one request per container, so
// this will be the maximum concurrent request count.
setGlobalOptions({ maxInstances: 10 });

// Create and deploy your first functions
// https://firebase.google.com/docs/functions/get-started

// exports.helloWorld = onRequest((request, response) => {
//   logger.info("Hello logs!", {structuredData: true});
//   response.send("Hello from Firebase!");
// });

const {getMessaging} = require("firebase-admin/messaging");
const {FieldValue} = require("firebase-admin/firestore");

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
