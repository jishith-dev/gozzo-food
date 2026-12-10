import { getMessaging, getToken, deleteToken, isSupported } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging.js";
import { doc, updateDoc, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-functions.js";
import { app, auth, db } from "./firebase.js";

const VAPID = "BIXoKTHfr4_z-yWApw-vRclk7kEfCWSqZUGz99H_1Y9KCYX-DXfEaRwf6hd5s3Y01ns6UydMlPZ8BFT_f-taR48";

const guestTopic = httpsCallable(getFunctions(app, "asia-south1"), "guestTopic");

const PN = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.PushNotifications : null;
let nativeTok = null;

function getNativeTok() {
  return nativeTok || (nativeTok = (async () => {
    let p = await PN.checkPermissions();
    if (p.receive.startsWith("prompt")) p = await PN.requestPermissions();
    if (p.receive !== "granted") return null;
    return new Promise((res, rej) => {
      PN.addListener("registration", t => res(t.value));
      PN.addListener("registrationError", rej);
      PN.register();
    });
  })().catch(e => { nativeTok = null; throw e; }));
}

async function getTok() {
  if (PN) return getNativeTok();
  if (!(await isSupported())) return null;
  if ((await Notification.requestPermission()) !== "granted") return null;
  const reg = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
  await navigator.serviceWorker.ready;
  return getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: reg });
}

function onGesture(run) {
  if (PN) return run();
  if (!("Notification" in window)) return;
  if (Notification.permission === "granted") run();
  else if (Notification.permission === "default") document.addEventListener("click", run, { once: true });
}

// signed-in user: token saved on their user doc, removed from guest topic
export function enablePush(uid) {
  onGesture(async () => {
    try {
      const token = await getTok();
      if (!token) return;
      await updateDoc(doc(db, "users", uid), { fcmTokens: arrayUnion(token) });
      guestTopic({ token, subscribe: false }).catch(() => {});
    } catch (e) { console.error("push", e); }
  });
}

// guest (not signed in): token subscribed to "guests" topic, nothing stored in Firestore
export function enableGuestPush() {
  onGesture(async () => {
    try {
      const token = await getTok();
      if (token) await guestTopic({ token, subscribe: true });
    } catch (e) { console.error("guest push", e); }
  });
}

export async function disablePush() {
  try {
    const uid = auth.currentUser?.uid;
    if (PN) {
      const token = await nativeTok;
      if (uid && token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(token) });
      await PN.unregister();
      nativeTok = null;
      return;
    }
    const reg = await navigator.serviceWorker.getRegistration("/firebase-messaging-sw.js");
    if (!reg) return;
    const m = getMessaging(app);
    const token = await getToken(m, { vapidKey: VAPID, serviceWorkerRegistration: reg });
    if (uid && token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(token) });
    await deleteToken(m);
  } catch (e) { console.error("push off", e); }
}