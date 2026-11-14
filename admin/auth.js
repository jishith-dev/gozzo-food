import { auth, db } from "./firebase.js";
import {
  signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

export const session = { user: null, profile: null };

let listener = () => {};
export const onSession = fn => (listener = fn);

const $ = s => document.querySelector(s);
const msg = $("#authMsg");
const submit = $("#authSubmit");
const LOCK = "gz_admin_lock";

export function note(text, type = "err") {
  msg.textContent = text;
  msg.className = "msg " + (text ? type : "");
}

const lockState = () => { try { return JSON.parse(localStorage.getItem(LOCK)) || { n: 0, until: 0 }; } catch { return { n: 0, until: 0 }; } };
const saveLock = s => { try { localStorage.setItem(LOCK, JSON.stringify(s)); } catch {} };

onAuthStateChanged(auth, async u => {
  session.user = null;
  session.profile = null;
  if (u) {
    let ok = false;
    try {
      if (u.emailVerified) {
        const s = await getDoc(doc(db, "users", u.uid));
        if (s.exists() && s.data().role === "admin" && s.data().blocked !== true) {
          session.user = u;
          session.profile = s.data();
          ok = true;
        }
      }
    } catch (e) { console.error(e); }
    if (!ok) {
      await signOut(auth);
      note("Access denied.");
    }
  }
  try { listener(session); }
  finally {
    const boot = document.getElementById("boot");
    if (boot) { boot.classList.add("hide"); setTimeout(() => boot.remove(), 300); }
  }
});

$("#authForm").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("#aEmail").value.trim();
  const pass = $("#aPass").value;
  const lk = lockState();
  const wait = Math.ceil((lk.until - Date.now()) / 1000);
  if (wait > 0) return note(`Too many attempts. Try again in ${wait}s.`);
  if (!email || !pass) return note("Enter email and password.");
  note("");
  submit.classList.add("loading");
  submit.disabled = true;
  try {
    await setPersistence(auth, browserSessionPersistence);
    await signInWithEmailAndPassword(auth, email, pass);
    saveLock({ n: 0, until: 0 });
    $("#authForm").reset();
  } catch (err) {
    const n = lk.n + 1;
    saveLock({ n, until: n >= 5 ? Date.now() + Math.min(900, 60 * 2 ** (n - 5)) * 1000 : 0 });
    note(err.code === "auth/network-request-failed" ? "Network error." : "Invalid email or password.");
  }
  submit.classList.remove("loading");
  submit.disabled = false;
});

export const logout = () => signOut(auth);
