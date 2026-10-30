import { getApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getMessaging, getToken, isSupported } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging.js";
import { doc, updateDoc, arrayUnion } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { db } from "./firebase.js";

const VAPID = "BIXoKTHfr4_z-yWApw-vRclk7kEfCWSqZUGz99H_1Y9KCYX-DXfEaRwf6hd5s3Y01ns6UydMlPZ8BFT_f-taR48";

export function enablePush(uid) {
  document.addEventListener("click", async () => {
    try {
      if (!(await isSupported()) || !("Notification" in window)) return;
      if ((await Notification.requestPermission()) !== "granted") return;
      const reg = await navigator.serviceWorker.register("./firebase-messaging-sw.js");
      await navigator.serviceWorker.ready;
      const token = await getToken(getMessaging(getApp()), { vapidKey: VAPID, serviceWorkerRegistration: reg });
      if (token) await updateDoc(doc(db, "users", uid), { fcmTokens: arrayUnion(token) });
    } catch (e) { console.error("push", e); alert("push: " + (e.code || e.message)); }
  }, { once: true });
}
