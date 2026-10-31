import { getMessaging, getToken, deleteToken, isSupported } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging.js";
import { doc, updateDoc, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { app, auth, db } from "./firebase.js";

const VAPID = "BIXoKTHfr4_z-yWApw-vRclk7kEfCWSqZUGz99H_1Y9KCYX-DXfEaRwf6hd5s3Y01ns6UydMlPZ8BFT_f-taR48";

export function enablePush(uid) {
  if (!("Notification" in window)) return;
  const run = async () => {
    try {
      if (!(await isSupported())) return;
      if ((await Notification.requestPermission()) !== "granted") return;
      const reg = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
      await navigator.serviceWorker.ready;
      const token = await getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: reg });
      if (token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayUnion(token) });
    } catch (e) { console.error("push", e); }
  };
  if (Notification.permission === "granted") run();
  else if (Notification.permission === "default") document.addEventListener("click", run, { once: true });
}

export async function disablePush() {
  try {
    const uid = auth.currentUser?.uid;
    const reg = await navigator.serviceWorker.getRegistration("/firebase-messaging-sw.js");
    if (!reg) return;
    const m = getMessaging(app);
    const token = await getToken(m, { vapidKey: VAPID, serviceWorkerRegistration: reg });
    if (uid && token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayRemove(token) });
    await deleteToken(m);
  } catch (e) { console.error("push off", e); }
}
