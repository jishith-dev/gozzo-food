import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDQ3f_KuKQZMSMTePMrm8DqwHERFKVW89Q",
  authDomain: "gozzo-food.firebaseapp.com",
  projectId: "gozzo-food",
  storageBucket: "gozzo-food.firebasestorage.app",
  messagingSenderId: "561603244301",
  appId: "1:561603244301:web:efe11ca89c448fc06dc044"
};

export const app = initializeApp(firebaseConfig, "user");
export const auth = getAuth(app);
export const db = getFirestore(app);

export const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxXsy6PvrFSp7osInuxd3aAaxyleuL7imt02Eng_e7ENVBS5DCmzQuu6BLki08kyz_IUg/exec";

export const SERVICE = { name: "Chakkarakkal", lat: 11.8695, lng: 75.441, radiusKm: 10 };

export const PHONE = "918606564151";
export const WHATSAPP = "918606564151";