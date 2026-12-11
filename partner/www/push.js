import { getApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getMessaging, getToken, deleteToken, isSupported } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging.js";
import { doc, updateDoc, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { app, auth, db } from "./firebase.js";

const VAPID = "BIXoKTHfr4_z-yWApw-vRclk7kEfCWSqZUGz99H_1Y9KCYX-DXfEaRwf6hd5s3Y01ns6UydMlPZ8BFT_f-taR48";

const PN = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.PushNotifications : null;
let nativeTok = null;

async function nativePush(uid) {
  try {
    let p = await PN.checkPermissions();
    if (p.receive.startsWith("prompt")) p = await PN.requestPermissions();
    if (p.receive !== "granted") return;
    await PN.removeAllListeners();
    await PN.addListener("registration", async t => {
      nativeTok = t.value;
      await updateDoc(doc(db, "users", uid), { fcmTokens: arrayUnion(t.value) });
    });
    await PN.addListener("registrationError", e => console.error("push", e));
    await PN.register();
  } catch (e) { console.error("push", e); }
}

export function enablePush(uid) {
  if (PN) return nativePush(uid);
  document.addEventListener("click", async () => {
    try {
      if (!(await isSupported()) || !("Notification" in window)) return;
      if ((await Notification.requestPermission()) !== "granted") return;
      const reg = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
      await navigator.serviceWorker.ready;
      const token = await getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: reg });
      if (token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayUnion(token) });
    } catch (e) { console.error("push", e); }
  }, { once: true });
}

export async function disablePush() {
  try {
    const uid = auth.currentUser?.uid;
    
    if (PN) {
  if (uid && nativeTok) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(nativeTok) });
  await PN.unregister();
  return;
}

    const reg = await navigator.serviceWorker.ready;
    const m = getMessaging(app);
    const token = await getToken(m, { vapidKey: VAPID, serviceWorkerRegistration: reg });
    if (uid && token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(token) });
    await deleteToken(m);
  } catch (e) { console.error("push off", e); }
}
