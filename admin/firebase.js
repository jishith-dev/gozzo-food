import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { initializeFirestore } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app-check.js";

const APP_NAME = "admin";

const firebaseConfig = {
  apiKey: "AIzaSyDQ3f_KuKQZMSMTePMrm8DqwHERFKVW89Q",
  authDomain: "gozzo-food.firebaseapp.com",
  projectId: "gozzo-food",
  storageBucket: "gozzo-food.firebasestorage.app",
  messagingSenderId: "561603244301",
  appId: "1:561603244301:web:efe11ca89c448fc06dc044"
};

export const app = initializeApp(firebaseConfig, APP_NAME);

if (location.hostname === "localhost") {
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
}

initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider("6Ldp9jsuAAAAAG4CYcjNrYjW9jopawN92LpEMyZr"),
  isTokenAutoRefreshEnabled: true
});

export const auth = getAuth(app);
export const db = initializeFirestore(app, { experimentalForceLongPolling: true });
import { getStorage } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-storage.js";
export const storage = getStorage(app);
