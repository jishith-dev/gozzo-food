import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { initializeFirestore } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const APP_NAME = "admin";

const firebaseConfig = {
  apiKey: "AIzaSyDQ3f_KuKQZMSMTePMrm8DqwHERFKVW89Q",
  authDomain: "gozzo-food.firebaseapp.com",
  projectId: "gozzo-food",
  storageBucket: "gozzo-food.firebasestorage.app",
  messagingSenderId: "561603244301",
  appId: "1:561603244301:web:efe11ca89c448fc06dc044"
};

export const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyYFW4Km1ua27ixPIOocASWbEVQHNpKVDCJCCLHlR43I25_COg_7iV8rkCOqUZAGkDCrw/exec";

export const app = initializeApp(firebaseConfig, APP_NAME);
export const auth = getAuth(app);
export const db = initializeFirestore(app, { experimentalForceLongPolling: true });